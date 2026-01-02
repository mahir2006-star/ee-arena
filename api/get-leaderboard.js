const admin = require('firebase-admin');
const allowCors = require('./utils/cors'); // Adjust path if needed

// --- 1. GLOBAL INITIALIZATION (Performance Fix) ---
// This ensures we only connect to Firebase ONCE, not every time the button is clicked.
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
// (Logic is 100% Same as your original code)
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
        if (this.counter >= this.LIMIT) {
            await this.commit();
        }
    }

    async commit() {
        if (this.counter > 0) {
            await this.batch.commit();
            this.batch = this.db.batch(); 
            this.counter = 0;
        }
    }
}

// --- OPTIMIZED SYNC LOGIC ---
// (Logic is 100% Same as your original code)
async function syncLeaderboard(dbInstance) {
    try {
        const now = admin.firestore.Timestamp.now();

        // 1. Get Quizzes that expired but aren't processed
        const staleQuizzes = await dbInstance.collection('quizzes')
            .where('processed', '==', false)
            .where('expiryDate', '<=', now)
            .orderBy('expiryDate', 'asc')
            .get();

        if (staleQuizzes.empty) return;

        console.log("Starting background sync...");

        // 2. Fetch ALL users once 
        const allUsersSnap = await dbInstance.collection('users').get();
        const userMap = new Map();
        allUsersSnap.docs.forEach(doc => {
            userMap.set(doc.id, { ref: doc.ref, data: doc.data() });
        });

        const batchMgr = new BatchManager(dbInstance);

        for (const quizDoc of staleQuizzes.docs) {
            const quizId = quizDoc.id;
            
            const subsSnap = await dbInstance.collection('submissions').where('quizId', '==', quizId).get();
            const submittedUserIds = new Set();

            // A. Process Submitters
            for (const subDoc of subsSnap.docs) {
                const { userId, score, email } = subDoc.data();
                submittedUserIds.add(userId);

                const userEntry = userMap.get(userId);
                
                const current = userEntry ? (userEntry.data.currentStreak || 0) : 0;
                const best = userEntry ? (userEntry.data.maxStreak || 0) : 0;
                const nextStreak = current + 1;
                const nextMax = Math.max(best, nextStreak);

                if (userEntry) {
                    userEntry.data.currentStreak = nextStreak;
                    userEntry.data.maxStreak = nextMax;
                    userEntry.data.totalXP = (userEntry.data.totalXP || 0) + (score || 0);
                }

                const userRef = userEntry ? userEntry.ref : dbInstance.collection('users').doc(userId);
                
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

            // B. Process Missers
            for (const [uId, uEntry] of userMap.entries()) {
                if (!submittedUserIds.has(uId) && uEntry.data.currentStreak > 0) {
                    uEntry.data.currentStreak = 0;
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

        await batchMgr.commit();
        console.log("Background sync complete.");
    } catch (error) {
        console.error("Background Sync Error:", error);
    }
}

// --- MAIN HANDLER ---
const handler = async (req, res) => {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method Not Allowed' });

  try {
    // --- 1. TOKEN VERIFICATION (Security) ---
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
        return res.status(401).json({ error: 'Unauthorized: Missing token' });
    }

    const token = authHeader.split('Bearer ')[1];
    try {
        await admin.auth().verifyIdToken(token);
    } catch (authError) {
        console.error("Auth Error:", authError);
        return res.status(403).json({ error: 'Unauthorized: Invalid token' });
    }

    // --- 2. MAINTENANCE (Speed) ---
    // We execute this function but DO NOT wait for it to finish.
    // This allows the code to immediately jump to step 3.
    syncLeaderboard(db);

    // --- 3. FETCH LEADERBOARD (Response) ---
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