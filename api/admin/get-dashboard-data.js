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

    if (!ALLOWED_ADMINS.includes(email)) {
        return res.status(403).json({ error: 'Unauthorized' });
    }

    // --- Main Logic ---
    // Note: userId is no longer needed from body since we verified the token
    
    // Fetch quizzes
    const snap = await db.collection('quizzes').orderBy('createdAt', 'desc').get();
    
    const now = admin.firestore.Timestamp.now();
    const nowMillis = now.toMillis();

    const quizzes = snap.docs.map(doc => {
        const data = doc.data();
        let calculatedStatus = data.status || 'LIVE'; 

        // Safe timestamp conversion
        const visibleMillis = data.visibleAt && typeof data.visibleAt.toMillis === 'function' 
            ? data.visibleAt.toMillis() 
            : 0;
            
        const expiryMillis = data.expiryDate && typeof data.expiryDate.toMillis === 'function' 
            ? data.expiryDate.toMillis() 
            : Infinity;

        if (nowMillis < visibleMillis) calculatedStatus = 'UPCOMING';
        else if (nowMillis > expiryMillis) calculatedStatus = 'EXPIRED';

        return {
            id: doc.id,
            title: data.title,
            topic: data.topic,
            status: calculatedStatus,
            questionsCount: data.questionsCount || 0,
            duration: data.duration || 0,
            visibleAt: data.visibleAt, 
            expiryDate: data.expiryDate, 
            createdAt: data.createdAt
        };
    });

    return res.status(200).json({ quizzes });

  } catch (error) {
    console.error("DASHBOARD ERROR:", error);
    if (error.code === 'auth/id-token-expired') {
        return res.status(401).json({ error: 'Token expired' });
    }
    return res.status(500).json({ error: error.message });
  }
};

module.exports = allowCors(handler);