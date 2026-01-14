const admin = require('firebase-admin');
const allowCors = require('../utils/cors'); 

const ALLOWED_ADMINS = JSON.parse(process.env.ALLOWED_ADMINS || "[]");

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

const handler = async (req, res) => {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method Not Allowed' });

  try {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) return res.status(401).json({ error: 'Unauthorized' });
    const token = authHeader.split('Bearer ')[1];
    const decodedToken = await admin.auth().verifyIdToken(token);
    if (!ALLOWED_ADMINS.includes(decodedToken.email)) return res.status(403).json({ error: 'Unauthorized' });

    // 1. FETCH USERS & QUIZZES (No need to fetch submissions anymore)
    const [usersSnap, quizzesSnap] = await Promise.all([
        db.collection('users').get(),
        db.collection('quizzes').get() 
    ]);

    const batchMgr = new BatchManager(db);
    let archivedCount = 0;

    // 2. ZERO OUT USERS (Leaderboard Reset)
    usersSnap.forEach(doc => {
        batchMgr.add(batch => {
            batch.update(doc.ref, { totalPoints: 0 });
        });
    });

    // 3. ARCHIVE EXPIRED QUIZZES
    // We mark them so future regrades don't mess up the new leaderboard
    quizzesSnap.forEach(doc => {
        const data = doc.data();
        if (data.status === 'EXPIRED') {
            batchMgr.add(batch => {
                batch.update(doc.ref, { archived: true });
            });
            archivedCount++;
        }
    });

    await batchMgr.commit();

    console.log(`Reset complete. Users: ${usersSnap.size}, Quizzes Archived: ${archivedCount}`);
    res.status(200).json({ success: true, count: usersSnap.size, archivedCount });

  } catch (error) {
    console.error("Reset Error:", error);
    res.status(500).json({ error: error.message });
  }
};

module.exports = allowCors(handler);