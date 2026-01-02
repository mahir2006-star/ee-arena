const admin = require('firebase-admin');
const allowCors = require('../utils/cors');
const ALLOWED_ADMINS = JSON.parse(process.env.ALLOWED_ADMINS || "[]");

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
    const { userId, quizId } = req.body;

    // 1. Security Check
    const userRecord = await admin.auth().getUser(userId);
    if (!ALLOWED_ADMINS.includes(userRecord.email)) return res.status(403).json({ error: 'Unauthorized' });

    // 2. Fetch Quiz Meta
    const quizDoc = await db.collection('quizzes').doc(quizId).get();
    if (!quizDoc.exists) return res.status(404).json({ error: "Quiz not found" });

    // 3. Fetch Questions
    const qSnap = await db.collection('quizzes').doc(quizId).collection('questions').get();
    
    // Sort questions by ID (acceptable for now, keeps order stable between reloads)
    const questions = qSnap.docs
        .map(doc => ({ id: doc.id, ...doc.data() }))
        .sort((a,b) => a.id.localeCompare(b.id));

    return res.status(200).json({ meta: quizDoc.data(), questions });

  } catch (error) {
    return res.status(500).json({ error: error.message });
  }
};
module.exports = allowCors(handler);