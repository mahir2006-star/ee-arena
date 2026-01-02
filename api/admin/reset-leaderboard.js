// admin/reset-leaderboard.js
const admin = require('firebase-admin');

if (!admin.apps.length) {
  admin.initializeApp({
    credential: admin.credential.cert({
      projectId: process.env.FIREBASE_PROJECT_ID,
      clientEmail: process.env.FIREBASE_CLIENT_EMAIL,
      privateKey: process.env.FIREBASE_PRIVATE_KEY 
        ? process.env.FIREBASE_PRIVATE_KEY.replace(/\\n/g, '\n') 
        : undefined,
    }),
  });
}

const db = admin.firestore();

// --- 1. HELPER CLASS (Added this) ---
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

module.exports = async (req, res) => {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method Not Allowed' });
  }

  try {
    // 1. Get all users
    const usersSnapshot = await db.collection('users').get();
    
    if (usersSnapshot.empty) {
        return res.status(200).json({ message: "No users to reset." });
    }

    // 2. Prepare the Batch Manager (The Fix)
    const batchMgr = new BatchManager(db);
    let count = 0;

    // 3. Queue updates using the safe manager
    for (const doc of usersSnapshot.docs) {
      await batchMgr.add((batch) => {
          batch.update(doc.ref, { 
            totalPoints: 0 
          });
      });
      count++;
    }

    // 4. Final Commit
    await batchMgr.commit();

    console.log(`Reset leaderboard for ${count} users.`);
    return res.status(200).json({ success: true, count });

  } catch (error) {
    console.error("Reset Error:", error);
    return res.status(500).json({ error: error.message });
  }
};