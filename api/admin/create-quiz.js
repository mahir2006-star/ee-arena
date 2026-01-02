const admin = require('firebase-admin');
const allowCors = require('../utils/cors'); 

const ALLOWED_ADMINS = JSON.parse(process.env.ALLOWED_ADMINS || "[]");

// --- OPTIMIZATION 1: Global Initialization (Runs once, not every request) ---
if (!admin.apps.length) {
  admin.initializeApp({
    credential: admin.credential.cert({
      projectId: process.env.FIREBASE_PROJECT_ID,
      clientEmail: process.env.FIREBASE_CLIENT_EMAIL,
      privateKey: process.env.FIREBASE_PRIVATE_KEY.replace(/\\n/g, '\n'),
    }),
  });
}

// Initialize services globally
const db = admin.firestore();
const auth = admin.auth();

const handler = async (req, res) => {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method Not Allowed' });

  try {
    // --- OPTIMIZATION 2: Verify Token (Fast & Secure) ---
    // Instead of trusting body.userId, we verify the header token
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return res.status(401).json({ error: 'Missing or invalid authorization token' });
    }

    const token = authHeader.split('Bearer ')[1];
    
    // This is much faster than getUser() because it verifies the signature locally
    const decodedToken = await auth.verifyIdToken(token);
    const { uid, email } = decodedToken;

    if (!ALLOWED_ADMINS.includes(email)) {
        return res.status(403).json({ error: 'Unauthorized' });
    }

    // Main Logic
    // REMOVED: userId from req.body (we use 'uid' from the secure token now)
    const { meta, questions } = req.body;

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
      createdBy: uid, // Uses the verified UID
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
    // Handle expired tokens explicitly for better debugging
    if (error.code === 'auth/id-token-expired') {
        return res.status(401).json({ error: 'Token expired' });
    }
    return res.status(500).json({ error: error.message });
  }
};

module.exports = allowCors(handler);