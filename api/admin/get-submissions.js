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

    const adminRecord = await admin.auth().getUser(userId);
    if (!ALLOWED_ADMINS.includes(adminRecord.email)) return res.status(403).json({ error: 'Unauthorized' });

    // 1. Fetch Submissions
    const snap = await db.collection('submissions').where('quizId', '==', quizId).get();
    
    // 2. Optimization: Collect all User IDs first
    const userIds = [...new Set(snap.docs.map(d => d.data().userId))];
    const userMap = {};

    // 3. Bulk Fetch Users (Only if there are submissions)
    if (userIds.length > 0) {
        // Firebase limits getUsers to 100 per call, simple chunking logic:
        const chunks = [];
        for (let i = 0; i < userIds.length; i += 100) {
            chunks.push(userIds.slice(i, i + 100));
        }

        for (const chunk of chunks) {
             const userRecords = await admin.auth().getUsers(chunk.map(uid => ({ uid })));
             userRecords.users.forEach(u => {
                 userMap[u.uid] = { 
                     email: u.email, 
                     name: u.displayName || u.email.split('@')[0] 
                 };
             });
        }
    }

    // 4. Map Data
    const submissions = snap.docs.map(doc => {
        const data = doc.data();
        const profile = userMap[data.userId] || { email: "Unknown", name: "Student" };
        return {
            id: doc.id,
            ...data,
            email: profile.email,
            name: profile.name 
        };
    });

    return res.status(200).json({ submissions });

  } catch (error) {
    console.error("GET SUBMISSIONS ERROR:", error);
    return res.status(500).json({ error: error.message });
  }
};
module.exports=allowCors(handler);