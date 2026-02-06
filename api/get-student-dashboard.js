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

// 🟢 CONFIGURATION: PAUSE STREAKS DATE RANGE
// NOTE: Set 'END' to the day AFTER exams to give students a 1-day buffer to log back in!
const MIDSEM_CONFIG = {
    START: "2026-02-23", // YYYY-MM-DD (Inclusive)
    END:   "2026-03-09"  // YYYY-MM-DD (Inclusive) - Keep this 1 day after exams end
};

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

// --- SYNC ENGINE (OPTIMIZED FOR 210 USERS) ---
async function syncLeaderboard(dbInstance) {
    const now = admin.firestore.Timestamp.now();
    const nowJS = new Date(); 
    const batchMgr = new BatchManager(dbInstance);

    const sysRef = dbInstance.collection('system').doc('daily_scheduler');
    
    // 1. DAILY STREAK RESET LOGIC (IST ENFORCED)
    const IST_OFFSET = 5.5 * 60 * 60 * 1000;
    const nowIST = new Date(nowJS.getTime() + IST_OFFSET);
    const todayDateStringIST = nowIST.toISOString().split('T')[0];

    // 🟢 PAUSE CHECK: Only run reset logic if today is NOT in the exam range
    const isExamPause = (todayDateStringIST >= MIDSEM_CONFIG.START && todayDateStringIST <= MIDSEM_CONFIG.END);

    if (isExamPause) {
        console.log(`[Midsem Pause] Skipping streak reset for ${todayDateStringIST}`);
    } else {
        // --- ORIGINAL STREAK RESET LOGIC STARTS HERE ---
        
        // Read-Before-Lock Optimization
        const sysDocSnap = await sysRef.get();
        let shouldRunDailySync = true;
        if (sysDocSnap.exists && sysDocSnap.data().lastRun) {
            const lastRunUTC = sysDocSnap.data().lastRun.toDate();
            const lastRunIST = new Date(lastRunUTC.getTime() + IST_OFFSET);
            if (lastRunIST.toISOString().split('T')[0] === todayDateStringIST) {
                shouldRunDailySync = false;
            }
        }

        if (shouldRunDailySync) {
            try {
                await dbInstance.runTransaction(async (t) => {
                    const sysDoc = await t.get(sysRef);
                    let lastRunDateStringIST = "";
                    if (sysDoc.exists && sysDoc.data().lastRun) {
                        const lastRunUTC = sysDoc.data().lastRun.toDate();
                        const lastRunIST = new Date(lastRunUTC.getTime() + IST_OFFSET);
                        lastRunDateStringIST = lastRunIST.toISOString().split('T')[0];
                    }
                    if (lastRunDateStringIST === todayDateStringIST) return;

                    t.set(sysRef, { lastRun: now }, { merge: true });

                    const todayMidnightIST_Millis = Date.UTC(nowIST.getUTCFullYear(), nowIST.getUTCMonth(), nowIST.getUTCDate());
                    const yesterdayMidnightIST_Millis = todayMidnightIST_Millis - (24 * 60 * 60 * 1000);
                    const queryCutoffDate = new Date(yesterdayMidnightIST_Millis - IST_OFFSET);

                    const staleUsersSnap = await dbInstance.collection('users')
                        .where('currentStreak', '>', 0)
                        .where('lastActiveDate', '<', queryCutoffDate.toISOString()) 
                        .get();

                    if (!staleUsersSnap.empty) {
                        const resetBatch = dbInstance.batch();
                        let count = 0;
                        staleUsersSnap.docs.forEach(doc => {
                            resetBatch.update(doc.ref, { currentStreak: 0, archivedStreak: doc.data().currentStreak });
                            count++;
                        });
                        if (count > 0) await resetBatch.commit();
                    }
                });
            } catch (e) { console.warn("Daily Sync Contention:", e.message); }
        }
        // --- ORIGINAL STREAK RESET LOGIC ENDS HERE ---
    }

    // 2. QUIZ PROCESSING LOGIC (OPTIMIZED: Bulk Reads)
    // (This runs regardless of the exam pause)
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
        
        const isLockAcquired = await dbInstance.runTransaction(async (t) => {
            const freshDoc = await t.get(quizRef);
            if (!freshDoc.exists || freshDoc.data().processed === true || freshDoc.data().isProcessing === true) return false;
            t.update(quizRef, { isProcessing: true });
            return true;
        });

        if (!isLockAcquired) continue;

        try {
            const quizId = quizDocSnapshot.id;
            const subsSnap = await dbInstance.collection('submissions').where('quizId', '==', quizId).get();

            if (subsSnap.empty) {
                 await quizRef.update({ processed: true, status: 'EXPIRED', isProcessing: admin.firestore.FieldValue.delete() });
                 continue;
            }

            // --- BULK FETCH OPTIMIZATION START ---
            const userIds = [...new Set(subsSnap.docs.map(doc => doc.data().userId))];
            
            const userRefs = userIds.map(uid => dbInstance.collection('users').doc(uid));
            
            let userMap = new Map();
            if (userRefs.length > 0) {
                const userSnapshots = await dbInstance.getAll(...userRefs);
                userSnapshots.forEach(snap => {
                    if (snap.exists) userMap.set(snap.id, snap);
                });
            }
            // --- BULK FETCH OPTIMIZATION END ---

            for (const subDoc of subsSnap.docs) {
                const { userId, score, submittedAt, status } = subDoc.data();
                const userDoc = userMap.get(userId);

                if(userDoc) {
                      if (status === 'COMPLETED') {
                          const uData = userDoc.data();
                          const nextStreak = (uData.currentStreak || 0) + 1;
                          const nextMax = Math.max((uData.maxStreak || 0), nextStreak);

                          await batchMgr.add((batch) => {
                            batch.update(userDoc.ref, {
                                totalPoints: admin.firestore.FieldValue.increment(score || 0),
                                currentStreak: nextStreak,
                                maxStreak: nextMax,
                                lastActiveDate: submittedAt ? submittedAt.toDate().toISOString() : now.toDate().toISOString()
                            });
                            batch.update(subDoc.ref, { processed: true });
                        });
                      } else {
                          await batchMgr.add((batch) => {
                             batch.update(subDoc.ref, { processed: true, status: 'EXPIRED' });
                          });
                      }
                }
            }

            await batchMgr.add((batch) => {
                batch.update(quizRef, { 
                    processed: true, 
                    status: 'EXPIRED',
                    isProcessing: admin.firestore.FieldValue.delete()
                });
            });
            await batchMgr.commit();
        } catch (err) {
            console.error(`Error processing quiz ${quizDocSnapshot.id}`, err);
            await quizRef.update({ isProcessing: false }); 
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
    try {
        await syncLeaderboard(db);
    } catch (syncError) {
        console.warn("Background sync skipped due to contention:", syncError.message);
    }

    const now = admin.firestore.Timestamp.now();

    // 🟢 OPTIMIZED: Fetch ONLY 12 Quizzes and ONLY 20 Recent Submissions
    const [qSnap, sSnap, userDoc] = await Promise.all([
      db.collection('quizzes')
        .where('visibleAt', '<=', now)
        .orderBy('visibleAt', 'desc')
        .limit(12)
        .get(),
      
      db.collection('submissions')
        .where('userId', '==', userId)
        .orderBy('submittedAt', 'desc')
        .limit(20)
        .get(),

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