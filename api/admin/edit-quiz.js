const admin = require('firebase-admin');
const allowCors = require('../utils/cors'); 

// 🔒 SECURITY: List of Allowed Admins
const ALLOWED_ADMINS = JSON.parse(process.env.ALLOWED_ADMINS || "[]");

// --- OPTIMIZATION 1: Global Initialization ---
if (!admin.apps.length) {
  admin.initializeApp({
    credential: admin.credential.cert({
      projectId: process.env.FIREBASE_PROJECT_ID,
      clientEmail: process.env.FIREBASE_CLIENT_EMAIL,
      privateKey: process.env.FIREBASE_PRIVATE_KEY.replace(/\\n/g, '\n'),
    }),
  });
}

// Initialize services globally
const db = admin.firestore();
const auth = admin.auth();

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

const handler = async (req, res) => {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method Not Allowed' });

  try {
    // --- OPTIMIZATION 2: Verify Token (Fast & Secure) ---
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return res.status(401).json({ error: 'Missing or invalid authorization token' });
    }

    const token = authHeader.split('Bearer ')[1];
    const decodedToken = await auth.verifyIdToken(token);
    const { email } = decodedToken;

    // 🔒 Admin Check
    if (!ALLOWED_ADMINS.includes(email)) {
        return res.status(403).json({ error: 'Access Denied' });
    }

    // Main Logic - Note: 'userId' removed from body, we use token identity
    const { quizId, meta, questions, shouldRegrade } = req.body;

    const quizRef = db.collection('quizzes').doc(quizId);
    const quizDoc = await quizRef.get();
    
    if (!quizDoc.exists) return res.status(404).json({ error: 'Quiz not found' });
    const isAlreadyProcessed = quizDoc.data().processed === true;

    // 3. 🕒 Date Parsing
    const visibleAtDate = new Date(meta.visibleAt);
    const expiryDate = new Date(meta.expiry);

    if (isNaN(visibleAtDate.getTime()) || isNaN(expiryDate.getTime())) {
        return res.status(400).json({ error: "Invalid Date Format." });
    }

    // 4. Start Batch Manager
    const batchMgr = new BatchManager(db);

    // Update Main Quiz Data
    await batchMgr.add((batch) => {
        batch.update(quizRef, {
            title: meta.title,
            topic: meta.topic,
            duration: Number(meta.duration),
            visibleAt: admin.firestore.Timestamp.fromDate(visibleAtDate),
            expiryDate: admin.firestore.Timestamp.fromDate(expiryDate),
            totalPoints: questions.reduce((sum, q) => sum + (Number(q.points)||0), 0)
        });
    });

    // Update Questions
    for (const q of questions) {
        const qRef = quizRef.collection('questions').doc(q.id);
        await batchMgr.add((batch) => {
            batch.set(qRef, { ...q, points: Number(q.points) }, { merge: true });
        });
    }

    // 5. ⚡ REGRADE LOGIC
    if (shouldRegrade) {
        console.log(`Starting regrade for Quiz ${quizId}...`);
        
        // Fetch all submissions
        const subsSnap = await db.collection('submissions').where("quizId", "==", quizId).get();
        
        for (const subDoc of subsSnap.docs) {
            const subData = subDoc.data();
            const oldScore = subData.score || 0;
            let newScore = 0;
            const userAnswers = subData.answers || {};

            // Re-calculate Score
            questions.forEach((q, idx) => {
                const userAns = userAnswers[idx];
                if (userAns !== undefined && userAns !== null && userAns !== "") {
                    // MCQ
                    if (q.type === 'MCQ' && Number(userAns) === Number(q.correctIndex)) {
                        newScore += Number(q.points);
                    } 
                    // FIB
                    else if (q.type === 'FIB') {
                        const safeUser = String(userAns).trim().toLowerCase();
                        const safeCorrect = String(q.correctAnswer).trim().toLowerCase();
                        if (safeUser === safeCorrect) newScore += Number(q.points);
                    }
                    // MATCH
                    else if (q.type === 'MATCH') {
                        let allCorrect = true;
                        if(!userAns || typeof userAns !== 'object') allCorrect = false;
                        else {
                            q.matchPairs.forEach((pair, pairIdx) => {
                                if (String(userAns[pairIdx]).trim() !== String(pair.right).trim()) {
                                    allCorrect = false;
                                }
                            });
                        }
                        if (allCorrect) newScore += Number(q.points);
                    }
                }
            });

            // Update Submission
            await batchMgr.add((batch) => {
                batch.update(subDoc.ref, { score: newScore });
            });

            // Update XP (Only if processed)
            if (isAlreadyProcessed) {
                const scoreDiff = newScore - oldScore;
                if (scoreDiff !== 0) {
                    const userRef = db.collection('users').doc(subData.userId);
                    await batchMgr.add((batch) => {
                        batch.update(userRef, {
                            totalXP: admin.firestore.FieldValue.increment(scoreDiff)
                        });
                    });
                }
            }
        }
    }

    // 6. Final Commit
    await batchMgr.commit();
    
    return res.status(200).json({ success: true, message: "Quiz updated successfully" });

  } catch (error) {
    console.error("Edit Quiz Error:", error);
    if (error.code === 'auth/id-token-expired') {
        return res.status(401).json({ error: 'Token expired' });
    }
    return res.status(500).json({ error: error.message });
  }
};

module.exports = allowCors(handler);