const admin = require('firebase-admin');
const allowCors = require('./utils/cors');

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

const handler = async (req, res) => {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method Not Allowed' });

  try {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
        return res.status(401).json({ error: 'Missing token' });
    }
    const token = authHeader.split('Bearer ')[1];
    try {
        await admin.auth().verifyIdToken(token);
    } catch (authError) {
        return res.status(403).json({ error: 'Invalid token' });
    }

    // Purely fetch data (Sync is handled by dashboard)
    const leaderboardSnap = await db.collection('users')
      .orderBy('totalPoints', 'desc')
      .orderBy('maxStreak', 'desc')
      .limit(50)
      .get();

    let currentRank = 1;
    const leaderboard = leaderboardSnap.docs.map((doc, index) => {
      const data = doc.data();
      const points = data.totalPoints || 0;

      if (index > 0) {
        const prevDoc = leaderboardSnap.docs[index - 1].data();
        const prevPoints = prevDoc.totalPoints || 0;
        if (points < prevPoints) {
            currentRank = index + 1;
        }
      } else {
        currentRank = 1;
      }

      return {
        id: (data.userId || doc.id).substring(0, 12),
        email: data.email,
        totalPoints: points,
        maxStreak: data.maxStreak || 0,
        level: Math.floor(points / 100) + 1,
        rank: currentRank 
      };
    });

    return res.status(200).json({ leaderboard });

  } catch (error) {
    console.error("Leaderboard API Error:", error);
    return res.status(500).json({ error: error.message });
  }
};

module.exports = allowCors(handler);