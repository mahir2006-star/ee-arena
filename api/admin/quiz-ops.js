const admin = require('firebase-admin');
const allowCors = require('../utils/cors'); // Adjust path to utils/cors as needed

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

// --- HELPER: SAFE BATCH MANAGER (Required for Edit/Regrade) ---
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
    // --- OPTIMIZATION 2: Verify Token (Fast & Secure) ---
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return res.status(401).json({ error: 'Missing or invalid authorization token' });
    }

    const token = authHeader.split('Bearer ')[1];
    
    // Verify token & Check Admin
    const decodedToken = await auth.verifyIdToken(token);
    const { uid, email } = decodedToken;

    if (!ALLOWED_ADMINS.includes(email)) {
        return res.status(403).json({ error: 'Unauthorized' });
    }

    // --- ROUTING LOGIC ---
    // We look for an 'op' field to decide which logic block to run
    const { op, ...data } = req.body; 

    // ======================================================
    // 1. CREATE QUIZ 
    // ======================================================
    if (op === 'CREATE') {
        const { meta, questions } = data;
        
        const visibleAtTimestamp = admin.firestore.Timestamp.fromDate(new Date(meta.visibleAt));
        const expiryTimestamp = admin.firestore.Timestamp.fromDate(new Date(meta.expiry));

        const quizRef = db.collection('quizzes').doc();
        const batch = db.batch();

        batch.set(quizRef, {
            title: meta.title,
            topic: meta.topic,
            duration: Number(meta.duration),
            visibleAt: visibleAtTimestamp,
            expiryDate: expiryTimestamp,
            questionsCount: questions.length,
            totalPoints: questions.reduce((sum, q) => sum + (Number(q.points) || 0), 0),
            status: "LIVE",
            createdBy: uid, // Uses verified UID
            createdAt: admin.firestore.FieldValue.serverTimestamp(),
            processed: false
        });

        questions.forEach((q) => {
            const qRef = quizRef.collection('questions').doc(q.id);
            batch.set(qRef, {
                id: q.id,
                type: q.type,
                text: q.text,
                points: Number(q.points),
                options: q.options || [],
                correctIndex: q.correctIndex || 0,
                correctAnswer: q.correctAnswer || "",
                matchPairs: q.type === 'MATCH' ? q.matchPairs : [],
                media: q.media || [],
                solutionMedia: q.solutionMedia || []
            });
        });

        await batch.commit();
        return res.status(200).json({ success: true, quizId: quizRef.id });
    }

    // ======================================================
    // 2. EDIT / UPDATE QUIZ (Includes Regrade Logic)
    // ======================================================
    else if (op === 'UPDATE') {
        const { quizId, meta, questions, shouldRegrade } = data;
        const quizRef = db.collection('quizzes').doc(quizId);
        
        // Date Parsing
        const visibleAtDate = new Date(meta.visibleAt);
        const expiryDate = new Date(meta.expiry);

        if (isNaN(visibleAtDate.getTime()) || isNaN(expiryDate.getTime())) {
            return res.status(400).json({ error: "Invalid Date Format." });
        }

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

        // ⚡ REGRADE LOGIC
        if (shouldRegrade) {
            const quizDoc = await quizRef.get();
            const isAlreadyProcessed = quizDoc.exists && quizDoc.data().processed === true;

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
                                // 🟢 FIXED: Changed totalXP to totalPoints to match Register.js
                                totalPoints: admin.firestore.FieldValue.increment(scoreDiff) 
                            });
                        });
                    }
                }
            }
        }

        await batchMgr.commit();
        return res.status(200).json({ success: true, message: "Quiz updated successfully" });
    }

    // ======================================================
    // 3. GET QUIZ DETAILS (For Editing) 
    // ======================================================
    else if (op === 'GET_DETAILS') {
        const { quizId } = data;
        
        // Fetch Quiz Meta
        const quizDoc = await db.collection('quizzes').doc(quizId).get();
        if (!quizDoc.exists) return res.status(404).json({ error: "Quiz not found" });

        // Fetch Questions
        const qSnap = await db.collection('quizzes').doc(quizId).collection('questions').get();
        
        // Sort questions by ID
        const questions = qSnap.docs
            .map(doc => ({ id: doc.id, ...doc.data() }))
            .sort((a,b) => a.id.localeCompare(b.id));

        return res.status(200).json({ meta: quizDoc.data(), questions });
    }

    // ======================================================
    // 4. DELETE QUIZ (Bonus: Includes Delete Functionality)
    // ======================================================
    else if (op === 'DELETE') {
        const { quizId } = data;
        await db.collection('quizzes').doc(quizId).delete();
        // Note: For deep clean (sub-collections), use a recursive delete function if needed later.
        return res.status(200).json({ success: true });
    }

    else {
        return res.status(400).json({ error: "Invalid Operation (op)" });
    }

  } catch (error) {
    console.error("Quiz Ops Error:", error);
    if (error.code === 'auth/id-token-expired') {
        return res.status(401).json({ error: 'Token expired' });
    }
    return res.status(500).json({ error: error.message });
  }
};

module.exports = allowCors(handler);