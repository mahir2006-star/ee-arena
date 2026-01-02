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

// --- ⚡️ OPTIMIZED SYNC LOGIC ---
async function syncLeaderboard(dbInstance) {
    try {
        const now = admin.firestore.Timestamp.now();
        const todayStr = new Date().toDateString();

        // 🟢 ADDED BUFFER LOGIC:
        // Delay processing by 10 minutes to allow late submissions/network lag
        const BUFFER_MINUTES = 10;
        const cutoffMillis = now.toMillis() - (BUFFER_MINUTES * 60 * 1000);
        const processingCutoff = admin.firestore.Timestamp.fromMillis(cutoffMillis);

        // 1. Check for quizzes to process
        const staleQuizzes = await dbInstance.collection('quizzes')
            .where('processed', '==', false)
            // 🟢 UPDATED: Check against processingCutoff instead of 'now'
            .where('expiryDate', '<=', processingCutoff)
            .orderBy('expiryDate', 'asc')
            .get();

        if (staleQuizzes.empty) return;

        // 🟢 OPTIMIZATION 1: Only fetch users who have a streak to lose
        // This prevents reading the entire database for every expired quiz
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
            // They weren't in the initial 'activeStreak' fetch, so we get them now 
            // to ensure they get their XP.
            const missingUserIds = [];
            subsSnap.docs.forEach(doc => {
                const uid = doc.data().userId;
                if (!userMap.has(uid)) missingUserIds.push(uid);
            });

            if (missingUserIds.length > 0) {
                const missingDocs = await Promise.all(
                    missingUserIds.map(uid => dbInstance.collection('users').doc(uid).get())
                );
                missingDocs.forEach(doc => {
                    if (doc.exists) userMap.set(doc.id, { ref: doc.ref, data: doc.data() });
                });
            }

            // A. Update XP & Streak for Submitters
            for (const subDoc of subsSnap.docs) {
                const { userId, score } = subDoc.data();
                submittedUserIds.add(userId);
                
                const userEntry = userMap.get(userId);
                
                if (userEntry) {
                    const current = userEntry.data.currentStreak || 0;
                    const nextStreak = current + 1;
                    const nextMax = Math.max((userEntry.data.maxStreak || 0), nextStreak);

                    // Update memory map
                    userEntry.data.currentStreak = nextStreak;
                    userEntry.data.maxStreak = nextMax;
                    userEntry.data.totalPoints = (userEntry.data.totalPoints || 0) + (score || 0);

                    await batchMgr.add((batch) => {
                        batch.update(userEntry.ref, {
                            totalPoints: admin.firestore.FieldValue.increment(score || 0),
                            currentStreak: nextStreak,
                            maxStreak: nextMax,
                            lastActiveDate: now.toDate().toISOString() 
                        });
                    });
                }
                await batchMgr.add((batch) => {
                    batch.update(subDoc.ref, { processed: true });
                });
            }

            // B. 🛡️ SMART STREAK RESET (WITH ARCHIVE)
            for (const [uId, uEntry] of userMap.entries()) {
                const lastActive = uEntry.data.lastActiveDate ? new Date(uEntry.data.lastActiveDate).toDateString() : "";
                
                if (!submittedUserIds.has(uId) && lastActive !== todayStr && uEntry.data.currentStreak > 0) {
                    
                    // 🟢 SAVE BEFORE DELETE
                    const brokenStreak = uEntry.data.currentStreak;
                    uEntry.data.currentStreak = 0; // Update memory
                    
                    await batchMgr.add((batch) => {
                        batch.update(uEntry.ref, { 
                            currentStreak: 0,
                            archivedStreak: brokenStreak // Archive it so 'use-shield' can find it
                        });
                    });
                }
            }

            // C. Mark Quiz as processed
            await batchMgr.add((batch) => {
                batch.update(quizDoc.ref, { processed: true, status: 'EXPIRED' });
            });
        }
        await batchMgr.commit();
    } catch (error) {
        console.error("Sync Error:", error);
    }
}

// --- MAIN HANDLER ---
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

    // Run the sync (now safe/efficient)
    await syncLeaderboard(db);

    // 1. Fetch raw data sorted by points
    const leaderboardSnap = await db.collection('users')
      .orderBy('totalPoints', 'desc')
      .orderBy('maxStreak', 'desc')
      .limit(50)
      .get();

    // 🟢 2. CALCULATE RANKS (HANDLE TIES)
    let currentRank = 1;
    
    const leaderboard = leaderboardSnap.docs.map((doc, index) => {
      const data = doc.data();
      const points = data.totalPoints || 0;

      if (index > 0) {
        const prevDoc = leaderboardSnap.docs[index - 1].data();
        const prevPoints = prevDoc.totalPoints || 0;

        // If points are different, rank = actual position (index + 1)
        // Example: 100pts (Rank 1), 100pts (Rank 1), 90pts (Rank 3)
        if (points < prevPoints) {
            currentRank = index + 1;
        }
        // If points are equal, currentRank stays the same (Tie)
      } else {
        currentRank = 1;
      }

      return {
        id: (data.userId || doc.id).substring(0, 12),
        email: data.email,
        totalPoints: points,
        maxStreak: data.maxStreak || 0,
        level: Math.floor(points / 100) + 1,
        rank: currentRank // 🟢 Return the calculated rank
      };
    });

    return res.status(200).json({ leaderboard });

  } catch (error) {
    console.error("Leaderboard API Error:", error);
    return res.status(500).json({ error: error.message });
  }
};

module.exports = allowCors(handler);