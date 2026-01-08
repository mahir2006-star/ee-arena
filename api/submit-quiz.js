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
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return res.status(401).json({ error: 'Unauthorized: Missing token' });
  }

  const token = authHeader.split('Bearer ')[1];
  try {
      await admin.auth().verifyIdToken(token);
  } catch (authError) {
      return res.status(403).json({ error: 'Unauthorized: Invalid token' });
  }

  const { quizId, userId, userEmail, answers } = req.body;

  if (!quizId || !answers || !userId) {
    return res.status(400).json({ error: 'Missing required fields' });
  }

  // 🔴 SERVER SIDE VALIDATION
  if (Object.keys(answers).length === 0) {
    return res.status(400).json({ error: 'At least one question must be attempted to submit.' });
  }

  try {
    const quizRef = db.collection('quizzes').doc(quizId);
    const subRef = db.collection('submissions').doc(`${quizId}_${userId}`);
    const userRef = db.collection('users').doc(userId);
    
    const [quizDoc, subDoc] = await Promise.all([ quizRef.get(), subRef.get() ]);

    if (!quizDoc.exists) return res.status(404).json({ error: 'Quiz not found' });

    const quizData = quizDoc.data();
    const now = admin.firestore.Timestamp.now();

    const BUFFER_MILLIS = 2 * 60 * 1000; 
    if (now.toMillis() > (quizData.expiryDate.toMillis() + BUFFER_MILLIS)) {
       return res.status(403).json({ error: 'Submission Rejected: Deadline passed.' });
    }

    if (subDoc.exists && subDoc.data().status === 'COMPLETED') {
       return res.status(403).json({ error: 'Already completed.' });
    }

    const qSnap = await quizRef.collection('questions').get();
    
    // 🟢 CRITICAL FIX: Sort by Index (Primary) -> ID (Secondary)
    // Matches the Frontend order exactly.
    const sortedQuestions = qSnap.docs
        .map(doc => ({ id: doc.id, ...doc.data() }))
        .sort((a,b) => (a.index ?? 0) - (b.index ?? 0) || a.id.localeCompare(b.id, undefined, {numeric: true}));

    let serverScore = 0;

    // --- GRADING LOGIC ---
    sortedQuestions.forEach((qData, index) => {
        const userAns = answers[index];
        if (userAns !== undefined && userAns !== null && userAns !== "") {
            
            if (qData.type === 'MCQ') {
                if (Number(userAns) === Number(qData.correctIndex)) 
                    serverScore += (Number(qData.points) || 1);
            } 
            else if (qData.type === 'FIB') {
                const safeUser = String(userAns).trim().toLowerCase();
                const safeCorrect = String(qData.correctAnswer || "").trim().toLowerCase();
                if (safeUser === safeCorrect) serverScore += (Number(qData.points) || 1);
            }
            else if (qData.type === 'MATCH') {
                let allCorrect = true;
                if (!qData.matchPairs) allCorrect = false;
                else {
                    qData.matchPairs.forEach((pair, pairIdx) => {
                        const userVal = userAns[pairIdx];
                        if (String(userVal).trim() !== String(pair.right).trim()) allCorrect = false;
                    });
                }
                if (allCorrect) serverScore += (Number(qData.points) || 1);
            }
        }
    });

    // 🟢 CRITICAL CHANGE: USE BATCH
    const batch = db.batch();

    // Operation A: Save the Submission
    batch.set(subRef, {
        userId: userId,
        email: userEmail || "Anonymous", 
        quizId: quizId,
        answers: answers,
        score: serverScore,
        status: 'COMPLETED',
        processed: false,
        submittedAt: now
    }, { merge: true });

    // Operation B: Mark User as Active Today (The Safety Net)
    batch.update(userRef, {
        lastActiveDate: now.toDate().toISOString()
    });

    // Commit both at once
    await batch.commit();

    return res.status(200).json({ success: true, message: "Saved" });

  } catch (error) {
    console.error("Submit Error:", error);
    return res.status(500).json({ error: error.message });
  }
};
module.exports = allowCors(handler);