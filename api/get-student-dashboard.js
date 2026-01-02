const admin = require('firebase-admin');
const allowCors = require('./utils/cors'); // Check your path to utils

// --- 1. SAFE BATCH MANAGER CLASS ---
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

// --- 2. OPTIMIZED SYNC LOGIC (Safe for 200+ Students) ---
async function syncLeaderboard(db) {
    const now = admin.firestore.Timestamp.now();

    // Get unprocessed expired quizzes
    const staleQuizzes = await db.collection('quizzes')
        .where('processed', '==', false)
        .where('expiryDate', '<=', now)
        .orderBy('expiryDate', 'asc')
        .get();

    if (staleQuizzes.empty) return;

    // Fetch ALL users once (1 Read vs 210 Reads)
    const allUsersSnap = await db.collection('users').get();
    const userMap = new Map();
    allUsersSnap.docs.forEach(doc => {
        userMap.set(doc.id, { ref: doc.ref, data: doc.data() });
    });

    const batchMgr = new BatchManager(db);

    for (const quizDoc of staleQuizzes.docs) {
        const quizId = quizDoc.id;
        
        // Fetch submissions for this quiz
        const subsSnap = await db.collection('submissions').where('quizId', '==', quizId).get();
        const submittedUserIds = new Set();

        // A. Process Submitters
        for (const subDoc of subsSnap.docs) {
            const { userId, score, email } = subDoc.data();
            submittedUserIds.add(userId);

            const userEntry = userMap.get(userId);
            
            // Calculate Streaks in Memory
            const current = userEntry ? (userEntry.data.currentStreak || 0) : 0;
            const best = userEntry ? (userEntry.data.maxStreak || 0) : 0;
            const nextStreak = current + 1;
            const nextMax = Math.max(best, nextStreak);

            // Update Map (so next quiz loop sees updated data)
            if (userEntry) {
                userEntry.data.currentStreak = nextStreak;
                userEntry.data.maxStreak = nextMax;
                userEntry.data.totalXP = (userEntry.data.totalXP || 0) + (score || 0);
            }

            // Queue Updates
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

        // B. Process Missers (Reset Streak)
        for (const [uId, uEntry] of userMap.entries()) {
            if (!submittedUserIds.has(uId) && uEntry.data.currentStreak > 0) {
                uEntry.data.currentStreak = 0; // Update memory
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
}

// --- 3. MAIN HANDLER ---
const handler = async (req, res) => {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method Not Allowed' });

  const { userId } = req.body;
  if (!userId) return res.status(400).json({ error: 'Missing userId' });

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

    // 1. Run Maintenance (Safe Version)
    // We run this BEFORE fetching data so the dashboard shows up-to-date stats
    await syncLeaderboard(db);

    const now = admin.firestore.Timestamp.now();

    // 2. Fetch Data (Parallel)
    const [qSnap, sSnap, userDoc] = await Promise.all([
      db.collection('quizzes').where('visibleAt', '<=', now).orderBy('visibleAt', 'desc').get(),
      db.collection('submissions').where('userId', '==', userId).get(),
      db.collection('users').doc(userId).get()
    ]);

    // 3. Calculate Rank
    let userStats = { totalXP: 0, currentStreak: 0, maxStreak: 0 };
    let rank = "N/A";
    
    if (userDoc.exists) {
      userStats = userDoc.data();
      // Count how many users have MORE XP than current user
      const countSnap = await db.collection('users')
        .where('totalXP', '>', userStats.totalXP || 0)
        .count()
        .get();
      
      rank = countSnap.data().count + 1;
    }

    // 4. Format Data
    const submissions = sSnap.docs.map(doc => doc.data());
    
    const quizzes = qSnap.docs.map(doc => {
      const data = doc.data();
      
      // Determine Status Logic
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
        expiryDate: data.expiryDate, // Frontend will format this
        visibleAt: data.visibleAt,   // Frontend needs this to show start time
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