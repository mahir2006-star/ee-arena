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
    const { userId } = req.body;

    const userRecord = await admin.auth().getUser(userId);
    if (!ALLOWED_ADMINS.includes(userRecord.email)) return res.status(403).json({ error: 'Unauthorized' });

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
    return res.status(500).json({ error: error.message });
  }
};
module.exports=allowCors(handler);