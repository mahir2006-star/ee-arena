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

// --- HELPER: SAFE BATCH MANAGER ---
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

// --- SYNC ENGINE (Merged Here) ---
async function syncLeaderboard(dbInstance) {
    const now = admin.firestore.Timestamp.now();
    const batchMgr = new BatchManager(dbInstance);

    // ---------------------------------------------------------
    // PART 1: DAILY RESET (Lazy Execution / Pseudo-Cron)
    // ---------------------------------------------------------
    const sysRef = dbInstance.collection('system').doc('daily_scheduler');
    
    await dbInstance.runTransaction(async (t) => {
        const sysDoc = await t.get(sysRef);
        let lastRunMillis = 0;
        if (sysDoc.exists) {
            lastRunMillis = sysDoc.data().lastRun?.toMillis() || 0;
        }

        const twentyFourHours = 24 * 60 * 60 * 1000;
        // If run recently, SKIP this part
        if (now.toMillis() - lastRunMillis < twentyFourHours) {
            return; 
        }

        // Mark as run IMMEDIATELY so other requests don't try
        t.set(sysRef, { lastRun: now }, { merge: true });

        // Calculate "Yesterday Midnight"
        const yesterday = new Date();
        yesterday.setDate(yesterday.getDate() - 1);
        yesterday.setHours(0, 0, 0, 0);

        // Find users who missed a full day
        // Note: We run this query outside the transaction lock for performance
        const staleUsersSnap = await dbInstance.collection('users')
            .where('currentStreak', '>', 0)
            .where('lastActiveDate', '<', yesterday.toISOString()) 
            .get();

        if (!staleUsersSnap.empty) {
            const resetBatch = dbInstance.batch();
            let count = 0;
            staleUsersSnap.docs.forEach(doc => {
                const data = doc.data();
                resetBatch.update(doc.ref, {
                    currentStreak: 0,
                    archivedStreak: data.currentStreak
                });
                count++;
                // In production, if count > 400, commit and create new batch
            });
            await resetBatch.commit();
        }
    });

    // ---------------------------------------------------------
    // PART 2: PROCESS EXPIRED QUIZZES
    // ---------------------------------------------------------
    const BUFFER_MINUTES = 10;
    const processingCutoff = admin.firestore.Timestamp.fromMillis(now.toMillis() - (BUFFER_MINUTES * 60 * 1000));

    const staleQuizzes = await dbInstance.collection('quizzes')
        .where('processed', '==', false)
        .where('expiryDate', '<=', processingCutoff)
        .orderBy('expiryDate', 'asc')
        .get();

    if (staleQuizzes.empty) return;

    for (const quizDocSnapshot of staleQuizzes.docs) {
        const quizRef = quizDocSnapshot.ref;

        // 🔒 LOCKING MECHANISM
        const isLockAcquired = await dbInstance.runTransaction(async (t) => {
            const freshDoc = await t.get(quizRef);
            if (!freshDoc.exists) return false;
            const data = freshDoc.data();
            // If processed or currently processing, skip
            if (data.processed === true || data.isProcessing === true) return false;
            t.update(quizRef, { isProcessing: true });
            return true;
        });

        if (!isLockAcquired) continue;

        try {
            const quizId = quizDocSnapshot.id;
            const subsSnap = await dbInstance.collection('submissions').where('quizId', '==', quizId).get();

            // Award Points (Only to those who submitted)
            for (const subDoc of subsSnap.docs) {
                const { userId, score, submittedAt } = subDoc.data();
                const userRef = dbInstance.collection('users').doc(userId);
                
                const userDoc = await userRef.get();
                if(userDoc.exists) {
                     const uData = userDoc.data();
                     const nextStreak = (uData.currentStreak || 0) + 1;
                     const nextMax = Math.max((uData.maxStreak || 0), nextStreak);

                     await batchMgr.add((batch) => {
                        batch.update(userRef, {
                            totalPoints: admin.firestore.FieldValue.increment(score || 0),
                            currentStreak: nextStreak,
                            maxStreak: nextMax,
                            lastActiveDate: submittedAt ? submittedAt.toDate().toISOString() : now.toDate().toISOString()
                        });
                        batch.update(subDoc.ref, { processed: true });
                    });
                }
            }

            // Mark Quiz Done & Remove Lock
            await batchMgr.add((batch) => {
                // ✅ FIXED: Used quizRef instead of undefined variable
                batch.update(quizRef, { 
                    processed: true, 
                    status: 'EXPIRED',
                    isProcessing: admin.firestore.FieldValue.delete()
                });
            });

        } catch (err) {
            console.error(`Error processing quiz ${quizDocSnapshot.id}`, err);
            await quizRef.update({ isProcessing: false }); // Release lock on error
        }
    }
    await batchMgr.commit();
}

// --- MAIN HANDLER ---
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
    // Trigger the merged sync engine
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