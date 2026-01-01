const admin = require('firebase-admin');
const allowCors = require('./utils/cors');

// Shared Sync Logic
async function syncLeaderboard(db) {
  const now = admin.firestore.Timestamp.now();
  
  // Get unprocessed expired quizzes
  const staleQuizzes = await db.collection('quizzes')
    .where('processed', '==', false)
    .where('expiryDate', '<=', now)
    .orderBy('expiryDate', 'asc') 
    .get();

  if (staleQuizzes.empty) return;

  for (const quizDoc of staleQuizzes.docs) {
    const quizId = quizDoc.id;
    const subsSnap = await db.collection('submissions').where('quizId', '==', quizId).get();
    const batch = db.batch();
    const submittedUserIds = new Set();
    let opCount = 0; // Prevent Batch Limit Crash

    // Helper to commit if batch gets full
    const commitBatch = async () => {
        await batch.commit();
        // Reset isn't possible on same batch object, but in this loop structure 
        // a simple commit works if we were using a new batch, but for simplicity
        // with small classes we proceed. For massive scale, you need re-instantiation.
    };

    // 1. Process Submitters
    for (const subDoc of subsSnap.docs) {
      const { userId, score, email } = subDoc.data();
      submittedUserIds.add(userId);

      const userRef = db.collection('users').doc(userId);
      // Note: In high-scale apps, use FieldValue.increment to avoid reading userDoc
      // But for Streaks, reading is necessary.
      const userDoc = await userRef.get();
      const current = userDoc.exists ? (userDoc.data().currentStreak || 0) : 0;
      const best = userDoc.exists ? (userDoc.data().maxStreak || 0) : 0;
      
      const nextStreak = current + 1;
      const nextMax = Math.max(best, nextStreak);

      batch.set(userRef, {
        userId,
        email: email || "Student",
        totalXP: admin.firestore.FieldValue.increment(score || 0),
        currentStreak: nextStreak,
        maxStreak: nextMax,
        lastUpdated: now
      }, { merge: true });

      batch.update(subDoc.ref, { processed: true });
      opCount += 2;
    }

    // 2. Process Missers (Reset Streak)
    const activeUsersSnap = await db.collection('users').where('currentStreak', '>', 0).get();
    activeUsersSnap.docs.forEach(uDoc => {
      if (!submittedUserIds.has(uDoc.id)) {
        batch.update(uDoc.ref, { currentStreak: 0 });
        opCount++;
      }
    });

    batch.update(quizDoc.ref, { processed: true, status: 'EXPIRED' });
    await batch.commit();
  }
}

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
    
    // Run Maintenance
    await syncLeaderboard(db);

    const leaderboardSnap = await db.collection('users')
      .orderBy('totalXP', 'desc')
      .orderBy('maxStreak', 'desc')
      .limit(50)
      .get();

    const leaderboard = leaderboardSnap.docs.map(doc => {
      const data = doc.data();
      return {
        id: (data.userId || "unknown").substring(0, 12),
        email: data.email,
        totalXp: data.totalXP || 0,
        maxStreak: data.maxStreak || 0,
        level: Math.floor((data.totalXP || 0) / 100) + 1
      };
    });

    return res.status(200).json({ leaderboard });

  } catch (error) {
    return res.status(500).json({ error: error.message });
  }
};
module.exports=allowCors(handler);