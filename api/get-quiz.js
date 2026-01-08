const admin = require('firebase-admin');
const allowCors = require('./utils/cors');

if (!admin.apps.length) {
    admin.initializeApp({
        credential: admin.credential.cert({
            projectId: process.env.FIREBASE_PROJECT_ID,
            clientEmail: process.env.FIREBASE_CLIENT_EMAIL,
            privateKey: process.env.FIREBASE_PRIVATE_KEY.replace(/\\n/g, '\n'),
        }),
    });
}
const db = admin.firestore();

const handler = async (req, res) => {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method Not Allowed' });

  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) return res.status(401).json({ error: 'Unauthorized' });
  const token = authHeader.split('Bearer ')[1];
  try { await admin.auth().verifyIdToken(token); } catch (e) { return res.status(403).json({ error: 'Invalid' }); }

  const { quizId, userId } = req.body; 

  const quizDoc = await db.collection('quizzes').doc(quizId).get();
  if (!quizDoc.exists) return res.status(404).json({ error: 'Quiz not found' });
  
  const quizData = quizDoc.data();
  const subRef = db.collection('submissions').doc(`${quizId}_${userId}`);
  const subDoc = await subRef.get();
  
  const now = admin.firestore.Timestamp.now();
  const nowMillis = now.toMillis();
  const expiryMillis = quizData.expiryDate.toMillis();
  const isExpired = nowMillis > expiryMillis;
  
  // 🟢 1. CALCULATE HARD DEADLINE GAP (in seconds)
  // This is the absolute maximum time anyone can have right now
  const secondsToExpiry = (expiryMillis - nowMillis) / 1000;

  let mode = 'TAKE';
  let timeLeft = 0;
  let savedAnswers = {};
  let score = null;

  if (subDoc.exists) {
      const subData = subDoc.data();
      savedAnswers = subData.answers || {};
      score = subData.score;
      if (subData.status === 'COMPLETED') mode = isExpired ? 'REVIEW_FULL' : 'REVIEW_RESTRICTED';
      else {
          if (isExpired) mode = 'REVIEW_FULL';
          else {
              mode = 'TAKE';
              const startedAt = subData.startedAt.toDate();
              const durationSec = (quizData.duration || 15) * 60;
              const elapsedSec = (new Date() - startedAt) / 1000;
              
              // 🟢 2. RETURNING USER LOGIC
              // Calculate normal remaining time
              const normalTimeLeft = durationSec - elapsedSec;
              // Clamp: Take the SMALLER of (Normal Time) vs (Time to Deadline)
              timeLeft = Math.max(0, Math.min(normalTimeLeft, secondsToExpiry));
          }
      }
  } else {
      if (isExpired) mode = 'REVIEW_FULL';
      else {
          mode = 'TAKE';
          
          // 🟢 3. NEW USER LOGIC
          const fullDurationSec = (quizData.duration || 15) * 60;
          // Clamp: Take the SMALLER of (Full Duration) vs (Time to Deadline)
          timeLeft = Math.max(0, Math.min(fullDurationSec, secondsToExpiry));

          await subRef.set({ userId, quizId, startedAt: now, status: 'IN_PROGRESS', score: 0 });
      }
  }

  const qSnap = await db.collection('quizzes').doc(quizId).collection('questions').get();
  
  const rawQuestions = qSnap.docs
      .map(doc => ({ id: doc.id, ...doc.data() }))
      .sort((a,b) => (a.index ?? 0) - (b.index ?? 0) || a.id.localeCompare(b.id, undefined, {numeric: true}));

  const questions = rawQuestions.map(d => {
      const q = {
        id: d.id, text: d.text, type: d.type, options: d.options || [],
        media: d.media || [], points: d.points, matchPairs: [], 
      };
      if (d.type === 'MATCH' && d.matchPairs) {
          if (mode === 'REVIEW_FULL') q.matchPairs = d.matchPairs; 
          else {
              const leftSide = d.matchPairs.map(p => p.left);
              const rightSide = d.matchPairs.map(p => p.right);
              for (let i = rightSide.length - 1; i > 0; i--) {
                  const j = Math.floor(Math.random() * (i + 1));
                  [rightSide[i], rightSide[j]] = [rightSide[j], rightSide[i]];
              }
              q.matchPairs = leftSide.map((left, i) => ({ left, right: rightSide[i] }));
          }
      }
      if (mode === 'REVIEW_FULL') {
          q.correctIndex = d.correctIndex;
          q.correctAnswer = d.correctAnswer;
          q.solutionMedia = d.solutionMedia;
      }
      return q;
  });

  return res.status(200).json({
      questions,
      timeLeft: Math.floor(timeLeft),
      mode, savedAnswers, score,
      totalPoints: quizData.totalPoints,
      expiryDate: quizData.expiryDate
  });
};
module.exports = allowCors(handler);