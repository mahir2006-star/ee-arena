const admin = require('firebase-admin');
// 1. Import the CORS helper (Adjust path if your folders are different)
const allowCors = require('../utils/cors'); 

const ALLOWED_ADMINS = JSON.parse(process.env.ALLOWED_ADMINS || "[]");

// 2. Define your main logic as a function (do not export it yet)
const handler = async (req, res) => {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method Not Allowed' });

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
    const { meta, questions, userId } = req.body;

    const userRecord = await admin.auth().getUser(userId);
    if (!ALLOWED_ADMINS.includes(userRecord.email)) return res.status(403).json({ error: 'Unauthorized' });

    const visibleAtTimestamp = admin.firestore.Timestamp.fromDate(new Date(meta.visibleAt));
    const expiryTimestamp = admin.firestore.Timestamp.fromDate(new Date(meta.expiry));

    const quizRef = db.collection('quizzes').doc();
    const batch = db.batch();

    batch.set(quizRef, {
      title: meta.title,
      topic: meta.topic,
      duration: Number(meta.duration),
      visibleAt: visibleAtTimestamp,
      expiryDate: expiryTimestamp,
      questionsCount: questions.length,
      totalPoints: questions.reduce((sum, q) => sum + (Number(q.points) || 0), 0),
      status: "LIVE",
      createdBy: userId,
      createdAt: admin.firestore.FieldValue.serverTimestamp(),
      processed: false
    });

    questions.forEach((q) => {
      const qRef = quizRef.collection('questions').doc(q.id);
      batch.set(qRef, {
        id: q.id,
        type: q.type,
        text: q.text,
        points: Number(q.points),
        options: q.options || [],
        correctIndex: q.correctIndex || 0,
        correctAnswer: q.correctAnswer || "",
        matchPairs: q.type === 'MATCH' ? q.matchPairs : [],
        media: q.media || [],
        solutionMedia: q.solutionMedia || []
      });
    });

    await batch.commit();
    return res.status(200).json({ success: true, quizId: quizRef.id });

  } catch (error) {
    return res.status(500).json({ error: error.message });
  }
};

// 3. Export the wrapped function
module.exports = allowCors(handler);