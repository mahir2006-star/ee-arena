const admin = require('firebase-admin');
const allowCors = require('./utils/cors'); // Adjust path if needed

// --- HELPER: SAFE BATCH MANAGER ---
// This class handles the 500-limit automatically
class BatchManager {
    constructor(db) {
        this.db = db;
        this.batch = db.batch();
        this.counter = 0;
        this.LIMIT = 400; // Safe limit (below 500)
    }

    async add(operation) {
        operation(this.batch);
        this.counter++;
        if (this.counter >= this.LIMIT) {
            await this.commit();
        }
    }

    async commit() {
        if (this.counter > 0) {
            await this.batch.commit();
            this.batch = this.db.batch(); // Start new batch
            this.counter = 0;
        }
    }
}

// --- OPTIMIZED SYNC LOGIC ---
async function syncLeaderboard(db) {
    const now = admin.firestore.Timestamp.now();

    // 1. Get Quizzes that expired but aren't processed
    const staleQuizzes = await db.collection('quizzes')
        .where('processed', '==', false)
        .where('expiryDate', '<=', now)
        .orderBy('expiryDate', 'asc')
        .get();

    if (staleQuizzes.empty) return;

    // 2. Fetch ALL users once (Much faster than 210 separate reads)
    // This allows us to calculate streaks in memory without DB hits
    const allUsersSnap = await db.collection('users').get();
    const userMap = new Map();
    allUsersSnap.docs.forEach(doc => {
        userMap.set(doc.id, { ref: doc.ref, data: doc.data() });
    });

    const batchMgr = new BatchManager(db);

    for (const quizDoc of staleQuizzes.docs) {
        const quizId = quizDoc.id;
        console.log(`Processing Quiz: ${quizId}`);

        // Fetch Submissions
        const subsSnap = await db.collection('submissions').where('quizId', '==', quizId).get();
        const submittedUserIds = new Set();

        // A. Process Submitters (XP + Streak Up)
        for (const subDoc of subsSnap.docs) {
            const { userId, score, email } = subDoc.data();
            submittedUserIds.add(userId);

            const userEntry = userMap.get(userId);
            
            // Calculate Streaks in Memory
            const current = userEntry ? (userEntry.data.currentStreak || 0) : 0;
            const best = userEntry ? (userEntry.data.maxStreak || 0) : 0;
            const nextStreak = current + 1;
            const nextMax = Math.max(best, nextStreak);

            // Update Map (so next quiz in loop sees updated streak)
            if (userEntry) {
                userEntry.data.currentStreak = nextStreak;
                userEntry.data.maxStreak = nextMax;
                userEntry.data.totalXP = (userEntry.data.totalXP || 0) + (score || 0);
            }

            // Add to Batch
            const userRef = userEntry ? userEntry.ref : db.collection('users').doc(userId);
            
            await batchMgr.add((batch) => {
                batch.set(userRef, {
                    userId,
                    email: email || "Student",
                    totalXP: admin.firestore.FieldValue.increment(score || 0),
                    currentStreak: nextStreak,
                    maxStreak: nextMax,
                    lastUpdated: now
                }, { merge: true });
            });

            await batchMgr.add((batch) => {
                batch.update(subDoc.ref, { processed: true });
            });
        }

        // B. Process Missers (Streak Reset)
        // We loop through our local map instead of querying DB again
        for (const [uId, uEntry] of userMap.entries()) {
            if (!submittedUserIds.has(uId) && uEntry.data.currentStreak > 0) {
                
                // Update Memory
                uEntry.data.currentStreak = 0;

                // Add to Batch
                await batchMgr.add((batch) => {
                    batch.update(uEntry.ref, { currentStreak: 0 });
                });
            }
        }

        // C. Mark Quiz Processed
        await batchMgr.add((batch) => {
            batch.update(quizDoc.ref, { processed: true, status: 'EXPIRED' });
        });
    }

    // Final Commit of whatever is left
    await batchMgr.commit();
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
    
    // 1. Run the Optimized Maintenance
    await syncLeaderboard(db);

    // 2. Fetch Top 50 for Display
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
    console.error("Leaderboard Error:", error);
    return res.status(500).json({ error: error.message });
  }
};

module.exports = allowCors(handler);