const admin = require('firebase-admin');
const allowCors = require('./utils/cors');

const handler = async (req, res) => {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method Not Allowed' });

  const { quizId, userId, userEmail, answers } = req.body;

  if (!quizId || !answers || !userId) {
    return res.status(400).json({ error: 'Missing required fields' });
  }

  try {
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

    const quizRef = db.collection('quizzes').doc(quizId);
    const subRef = db.collection('submissions').doc(`${quizId}_${userId}`);
    const [quizDoc, subDoc] = await Promise.all([ quizRef.get(), subRef.get() ]);

    if (!quizDoc.exists) return res.status(404).json({ error: 'Quiz not found' });

    const quizData = quizDoc.data();
    const now = admin.firestore.Timestamp.now();

    // 2-minute buffer for network lag
    const BUFFER_MILLIS = 2 * 60 * 1000; 
    if (now.toMillis() > (quizData.expiryDate.toMillis() + BUFFER_MILLIS)) {
       return res.status(403).json({ error: 'Submission Rejected: Deadline passed.' });
    }

    if (subDoc.exists && subDoc.data().status === 'COMPLETED') {
       return res.status(403).json({ error: 'Already completed.' });
    }

    const qSnap = await quizRef.collection('questions').get();
    
    // ⚠️ CRITICAL FIX: Sort questions by ID to match 'get-quiz' order
    const sortedQuestions = qSnap.docs
        .map(doc => ({ id: doc.id, ...doc.data() }))
        .sort((a,b) => a.id.localeCompare(b.id));

    let serverScore = 0;

    // Use sortedQuestions instead of qSnap.docs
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

    await subRef.set({
        userId: userId,
        email: userEmail || "Anonymous", 
        quizId: quizId,
        answers: answers,
        score: serverScore,
        status: 'COMPLETED',
        processed: false, // Essential for sync engine
        submittedAt: now
    }, { merge: true });

    return res.status(200).json({ success: true, message: "Saved" });

  } catch (error) {
    return res.status(500).json({ error: error.message });
  }
};
module.exports=allowCors(handler);