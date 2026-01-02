const admin = require('firebase-admin');
const allowCors = require('../utils/cors');
const ALLOWED_ADMINS = JSON.parse(process.env.ALLOWED_ADMINS || "[]");

// --- OPTIMIZATION 1: Global Initialization ---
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
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return res.status(401).json({ error: 'Missing or invalid authorization token' });
    }

    const token = authHeader.split('Bearer ')[1];
    const decodedToken = await auth.verifyIdToken(token);
    const { email } = decodedToken;

    // 1. Security Check
    if (!ALLOWED_ADMINS.includes(email)) {
        return res.status(403).json({ error: 'Unauthorized' });
    }

    // Main Logic
    // Note: userId is no longer needed from body
    const { quizId } = req.body;

    // 2. Fetch Quiz Meta
    const quizDoc = await db.collection('quizzes').doc(quizId).get();
    if (!quizDoc.exists) return res.status(404).json({ error: "Quiz not found" });

    // 3. Fetch Questions
    const qSnap = await db.collection('quizzes').doc(quizId).collection('questions').get();
    
    // Sort questions by ID
    const questions = qSnap.docs
        .map(doc => ({ id: doc.id, ...doc.data() }))
        .sort((a,b) => a.id.localeCompare(b.id));

    return res.status(200).json({ meta: quizDoc.data(), questions });

  } catch (error) {
    if (error.code === 'auth/id-token-expired') {
        return res.status(401).json({ error: 'Token expired' });
    }
    return res.status(500).json({ error: error.message });
  }
};

module.exports = allowCors(handler);