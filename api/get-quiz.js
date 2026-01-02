const admin = require('firebase-admin');
const allowCors = require('./utils/cors');

// --- 1. GLOBAL INITIALIZATION (Performance Fix) ---
// Runs once when server starts.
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

  try {
    // --- 2. SECURITY CHECK (Added) ---
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
        return res.status(401).json({ error: 'Unauthorized: Missing token' });
    }

    const token = authHeader.split('Bearer ')[1];
    try {
        await admin.auth().verifyIdToken(token);
    } catch (authError) {
        console.error("Auth Error:", authError);
        return res.status(403).json({ error: 'Unauthorized: Invalid token' });
    }
    // ---------------------------------

    const { quizId, userId } = req.body; 

    const quizDoc = await db.collection('quizzes').doc(quizId).get();
    if (!quizDoc.exists) return res.status(404).json({ error: 'Quiz not found' });
    
    const quizData = quizDoc.data();
    const subRef = db.collection('submissions').doc(`${quizId}_${userId}`);
    const subDoc = await subRef.get();

    const now = admin.firestore.Timestamp.now();
    const expiryDate = quizData.expiryDate; 
    const isExpired = now.toMillis() > expiryDate.toMillis();
    
    // --- 3. STATE LOGIC (Preserved) ---
    

    let mode = 'TAKE';
    let timeLeft = 0;
    let savedAnswers = {};
    let score = null;

    if (subDoc.exists) {
        const subData = subDoc.data();
        savedAnswers = subData.answers || {};
        score = subData.score;

        if (subData.status === 'COMPLETED') {
            mode = isExpired ? 'REVIEW_FULL' : 'REVIEW_RESTRICTED';
        } else {
            if (isExpired) {
                mode = 'REVIEW_FULL'; // Expired but not submitted
            } else {
                mode = 'TAKE';
                const startedAt = subData.startedAt.toDate();
                const durationSec = (quizData.duration || 15) * 60;
                const elapsedSec = (new Date() - startedAt) / 1000;
                timeLeft = Math.max(0, durationSec - elapsedSec);
            }
        }
    } else {
        if (isExpired) {
            mode = 'REVIEW_FULL'; // Never took it, now expired
        } else {
            mode = 'TAKE';
            const durationSec = (quizData.duration || 15) * 60;
            timeLeft = durationSec;
            await subRef.set({
                userId, quizId, startedAt: now, status: 'IN_PROGRESS', score: 0
            });
        }
    }

    const qSnap = await db.collection('quizzes').doc(quizId).collection('questions').get();
    
    // ⚠️ CRITICAL FIX: Sort questions by ID so they match the Admin Editor order
    const rawQuestions = qSnap.docs
        .map(doc => ({ id: doc.id, ...doc.data() }))
        .sort((a,b) => a.id.localeCompare(b.id));

    const questions = rawQuestions.map(d => {
      const q = {
        id: d.id,
        text: d.text,
        type: d.type,
        options: d.options || [],
        media: d.media || [],
        points: d.points,
        matchPairs: [], 
      };

      // Handle MATCH scrambling
      if (d.type === 'MATCH' && d.matchPairs) {
          if (mode === 'REVIEW_FULL') {
              q.matchPairs = d.matchPairs; 
          } else {
              // SCRAMBLE for Student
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

  } catch (error) {
    console.error("Quiz Fetch Error:", error);
    return res.status(500).json({ error: 'Server Error' });
  }
};
module.exports = allowCors(handler);