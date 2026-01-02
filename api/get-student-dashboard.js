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

class BatchManager {
    constructor(db) {
        this.db = db;
        this.batch = db.batch();
        this.counter = 0;
        this.LIMIT = 400; 
    }
    async add(operation) {
        operation(this.batch);
        this.counter++;
        if (this.counter >= this.LIMIT) await this.commit();
    }
    async commit() {
        if (this.counter > 0) {
            await this.batch.commit();
            this.batch = this.db.batch();
            this.counter = 0;
        }
    }
}

async function syncLeaderboard(dbInstance) {
    try {
        const now = admin.firestore.Timestamp.now();
        
        // 🟢 UPDATE START: Define Buffer Logic
        // This ensures we only process quizzes that expired at least 10 mins ago.
        const BUFFER_MINUTES = 10; 
        const bufferMillis = BUFFER_MINUTES * 60 * 1000;
        const processingCutoff = admin.firestore.Timestamp.fromMillis(now.toMillis() - bufferMillis);
        // 🟢 UPDATE END

        const todayStr = new Date().toDateString();

        const staleQuizzes = await dbInstance.collection('quizzes')
            .where('processed', '==', false)
            // 🟢 UPDATE: Check against 'processingCutoff' instead of 'now'
            .where('expiryDate', '<=', processingCutoff)
            .get();

        if (staleQuizzes.empty) return;

        // 🟢 OPTIMIZATION 1: Only fetch users who have a streak to lose
        const activeStreakUsersSnap = await dbInstance.collection('users')
            .where('currentStreak', '>', 0)
            .get();
            
        const userMap = new Map();
        activeStreakUsersSnap.docs.forEach(doc => {
            userMap.set(doc.id, { ref: doc.ref, data: doc.data() });
        });

        const batchMgr = new BatchManager(dbInstance);

        for (const quizDoc of staleQuizzes.docs) {
            const quizId = quizDoc.id;
            const subsSnap = await dbInstance.collection('submissions').where('quizId', '==', quizId).get();
            const submittedUserIds = new Set();

            // 🟢 OPTIMIZATION 2: Catch users with Streak 0 who submitted (New Players)
            // They weren't in the initial fetch, so we get them now to ensure they get points.
            const missingUserIds = [];
            subsSnap.docs.forEach(doc => {
                const uid = doc.data().userId;
                if (!userMap.has(uid)) missingUserIds.push(uid);
            });

            if (missingUserIds.length > 0) {
                // Fetch missing users in parallel
                const missingDocs = await Promise.all(
                    missingUserIds.map(uid => dbInstance.collection('users').doc(uid).get())
                );
                missingDocs.forEach(doc => {
                    if (doc.exists) userMap.set(doc.id, { ref: doc.ref, data: doc.data() });
                });
            }

            // A. UPDATE XP
            for (const subDoc of subsSnap.docs) {
                const { userId, score } = subDoc.data();
                submittedUserIds.add(userId);

                const userEntry = userMap.get(userId);
                if (userEntry) {
                    const oldStreak = userEntry.data.currentStreak || 0;
                    const newStreak = oldStreak + 1;
                    const newXP = (userEntry.data.totalPoints || 0) + (score || 0);

                    // Update local map so it reflects changes immediately
                    userEntry.data.totalPoints = newXP;
                    userEntry.data.currentStreak = newStreak;

                    await batchMgr.add((batch) => {
                        batch.update(userEntry.ref, {
                            totalPoints: newXP,
                            currentStreak: newStreak,
                            maxStreak: Math.max(newStreak, userEntry.data.maxStreak || 0),
                            lastActiveDate: now.toDate().toISOString()
                        });
                    });
                }
                await batchMgr.add((batch) => {
                    batch.update(subDoc.ref, { processed: true });
                });
            }

            // B. SMART STREAK RESET (WITH ARCHIVE)
            for (const [uId, uEntry] of userMap.entries()) {
                if (!submittedUserIds.has(uId)) {
                    const lastActiveStr = uEntry.data.lastActiveDate 
                        ? new Date(uEntry.data.lastActiveDate).toDateString() 
                        : "";

                    if (lastActiveStr !== todayStr && uEntry.data.currentStreak > 0) {
                        
                        // 🟢 SAVE BEFORE DELETE
                        const brokenStreak = uEntry.data.currentStreak;
                        uEntry.data.currentStreak = 0;
                        
                        await batchMgr.add((batch) => {
                            batch.update(uEntry.ref, { 
                                currentStreak: 0,
                                archivedStreak: brokenStreak // 🟢 Saved here
                            });
                        });
                    }
                }
            }

            await batchMgr.add((batch) => {
                batch.update(quizDoc.ref, { processed: true });
            });
        }
        await batchMgr.commit();
    } catch (error) {
        console.error("Background Sync Error:", error);
    }
}

const handler = async (req, res) => {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method Not Allowed' });

  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return res.status(401).json({ error: 'Unauthorized: Missing token' });
  }

  const token = authHeader.split('Bearer ')[1];
  try {
      await admin.auth().verifyIdToken(token);
  } catch (authError) {
      return res.status(403).json({ error: 'Unauthorized: Invalid token' });
  }

  const { userId } = req.body;
  if (!userId) return res.status(400).json({ error: 'Missing userId' });

  try {
    await syncLeaderboard(db);

    const now = admin.firestore.Timestamp.now();

    const [qSnap, sSnap, userDoc] = await Promise.all([
      db.collection('quizzes').where('visibleAt', '<=', now).orderBy('visibleAt', 'desc').get(),
      db.collection('submissions').where('userId', '==', userId).get(),
      db.collection('users').doc(userId).get()
    ]);

    let userStats = { totalPoints: 0, currentStreak: 0, maxStreak: 0, streakShields: 0, archivedStreak: 0 };
    let rank = "N/A";
    
    if (userDoc.exists) {
      userStats = userDoc.data();
      const countSnap = await db.collection('users')
        .where('totalPoints', '>', userStats.totalPoints || 0)
        .count()
        .get();
      rank = countSnap.data().count + 1;
    }

    const submissions = sSnap.docs.map(doc => doc.data());
    const quizzes = qSnap.docs.map(doc => {
      const data = doc.data();
      let serverStatus = 'LIVE';
      if (now.toMillis() > (data.expiryDate?.toMillis() || Infinity)) {
        serverStatus = 'EXPIRED';
      }
      return {
        id: doc.id,
        title: data.title,
        topic: data.topic,
        questionsCount: data.questionsCount || 0,
        duration: data.duration || 15,
        expiryDate: data.expiryDate, 
        visibleAt: data.visibleAt,   
        status: serverStatus 
      };
    });

    return res.status(200).json({ quizzes, submissions, userStats, rank });

  } catch (error) {
    console.error("Dashboard Error:", error);
    return res.status(500).json({ error: error.message });
  }
};

module.exports = allowCors(handler);