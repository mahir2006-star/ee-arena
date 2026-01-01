const admin = require('firebase-admin');
const allowCors = require('./utils/cors');

// 🔒 SECURITY: List of allowed emails
const ALLOWED_ADMINS = [
    'mahirj23@iitk.ac.in', 
    'imon@iitk.ac.in'
];

const handler = async (req, res) => {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method Not Allowed' });

  try {
    // 1. Initialize (Safe)
    if (!admin.apps.length) {
      if (!process.env.FIREBASE_PROJECT_ID || !process.env.FIREBASE_PRIVATE_KEY) {
        throw new Error('Missing Environment Variables');
      }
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

    if (!userId) return res.status(401).json({ error: 'Unauthorized: User ID missing.' });

    // 2. 🔒 STRICT AUTHORIZATION CHECK
    const userRecord = await admin.auth().getUser(userId);
    if (!ALLOWED_ADMINS.includes(userRecord.email)) {
        return res.status(403).json({ error: 'Access Denied. Admin privileges required.' });
    }

    // 3. Prepare Data Types
    // Ensure we handle date strings correctly
    const visibleAtDate = new Date(meta.visibleAt);
    const expiryDate = new Date(meta.expiry);
    
    // Check for invalid dates
    if (isNaN(visibleAtDate.getTime()) || isNaN(expiryDate.getTime())) {
        throw new Error("Invalid Date Format");
    }

    const visibleAtTimestamp = admin.firestore.Timestamp.fromDate(visibleAtDate);
    const expiryTimestamp = admin.firestore.Timestamp.fromDate(expiryDate);

    // 4. Create Main Quiz Document
    const quizRef = db.collection('quizzes').doc();
    
    const quizData = {
      title: meta.title,
      topic: meta.topic,
      duration: Number(meta.duration),
      visibleAt: visibleAtTimestamp,
      expiryDate: expiryTimestamp,
      questionsCount: questions.length,
      totalPoints: questions.reduce((sum, q) => sum + (Number(q.points) || 0), 0),
      status: "LIVE",
      createdBy: userId,
      creatorEmail: userRecord.email,
      createdAt: admin.firestore.FieldValue.serverTimestamp()
    };

    // 5. Initialize Batch Write
    const batch = db.batch();

    // Set Main Quiz Data
    batch.set(quizRef, quizData);

    // Set Questions Data
    questions.forEach((q) => {
      const qRef = quizRef.collection('questions').doc(q.id);
      
      // Sanitize and ensure correct types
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

    // 6. Commit
    await batch.commit();

    return res.status(200).json({ success: true, quizId: quizRef.id });

  } catch (error) {
    console.error("Create Quiz Error:", error);
    return res.status(500).json({ error: error.message || 'Server Error' });
  }
};
module.exports=allowCors(handler);