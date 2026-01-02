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
    const adminRecord = await admin.auth().getUser(userId);
    if (!ALLOWED_ADMINS.includes(adminRecord.email)) {
      return res.status(403).json({ error: 'Unauthorized' });
    }

    // 2. Fetch Submissions
    const snap = await db.collection('submissions')
      .where('quizId', '==', quizId)
      .get();

    // 3. Map Data directly from the document
    const submissions = snap.docs.map(doc => {
      const data = doc.data();
      
      return {
        id: doc.id,
        ...data,
        // ✅ Use the email already attached to the document
        // We use "No Email Found" only if the field is literally missing in Firestore
        email: data.email || "No Email Found",
        name: data.name || (data.email ? data.email.split('@')[0] : "Student")
      };
    });

    return res.status(200).json({ submissions });

  } catch (error) {
    console.error("GET SUBMISSIONS ERROR:", error);
    return res.status(500).json({ error: error.message });
  }
};

module.exports = allowCors(handler);