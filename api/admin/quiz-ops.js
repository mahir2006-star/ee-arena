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
const auth = admin.auth();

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
    if (!authHeader || !authHeader.startsWith('Bearer ')) return res.status(401).json({ error: 'Missing token' });
    const token = authHeader.split('Bearer ')[1];
    const decodedToken = await auth.verifyIdToken(token);
    const { email, uid } = decodedToken;

    if (!ALLOWED_ADMINS.includes(email)) return res.status(403).json({ error: 'Unauthorized' });

    const { op, ...data } = req.body; 

    // --- CREATE ---
    if (op === 'CREATE') {
        const { meta, questions } = data;
        const quizRef = db.collection('quizzes').doc();
        const batch = db.batch();

        batch.set(quizRef, {
            title: meta.title,
            topic: meta.topic,
            duration: Number(meta.duration),
            visibleAt: admin.firestore.Timestamp.fromDate(new Date(meta.visibleAt)),
            expiryDate: admin.firestore.Timestamp.fromDate(new Date(meta.expiry)),
            questionsCount: questions.length,
            totalPoints: questions.reduce((sum, q) => sum + (Number(q.points) || 0), 0),
            status: "LIVE",
            createdBy: uid,
            createdAt: admin.firestore.FieldValue.serverTimestamp(),
            processed: false,
            archived: false 
        });

        questions.forEach((q, idx) => {
            const qRef = quizRef.collection('questions').doc(q.id);
            batch.set(qRef, {
                id: q.id, index: idx, type: q.type, text: q.text,
                points: Number(q.points), options: q.options || [],
                correctIndex: q.correctIndex || 0, correctAnswer: q.correctAnswer || "",
                matchPairs: q.type === 'MATCH' ? q.matchPairs : [],
                media: q.media || [], solutionMedia: q.solutionMedia || []
            });
        });

        await batch.commit();
        return res.status(200).json({ success: true, quizId: quizRef.id });
    }

    // --- UPDATE ---
    else if (op === 'UPDATE') {
        const { quizId, meta, questions, shouldRegrade } = data;
        const quizRef = db.collection('quizzes').doc(quizId);
        const batchMgr = new BatchManager(db);

        // Update Metadata
        await batchMgr.add((batch) => {
            batch.update(quizRef, {
                title: meta.title,
                topic: meta.topic,
                duration: Number(meta.duration),
                visibleAt: admin.firestore.Timestamp.fromDate(new Date(meta.visibleAt)),
                expiryDate: admin.firestore.Timestamp.fromDate(new Date(meta.expiry)),
                totalPoints: questions.reduce((sum, q) => sum + (Number(q.points)||0), 0)
            });
        });

        // Update Questions
        for (let idx = 0; idx < questions.length; idx++) {
            const q = questions[idx];
            const qRef = quizRef.collection('questions').doc(q.id);
            await batchMgr.add((batch) => {
                batch.set(qRef, { ...q, points: Number(q.points), index: idx }, { merge: true });
            });
        }

        if (shouldRegrade) {
             const quizDoc = await quizRef.get();
             const quizData = quizDoc.data();
             const isAlreadyProcessed = quizDoc.exists && quizData.processed === true;
             
             // 🟢 PROTECTION: If archived, we do NOT touch user points.
             const isArchived = quizData.archived === true; 

             const subsSnap = await db.collection('submissions').where("quizId", "==", quizId).get();
             
             for (const subDoc of subsSnap.docs) {
                const subData = subDoc.data();
                const oldScore = subData.score || 0;
                let newScore = 0;
                const userAnswers = subData.answers || {};
                
                questions.forEach((q, idx) => {
                    const userAns = userAnswers[idx];
                    if (userAns !== undefined && userAns !== null && userAns !== "") {
                        if (q.type === 'MCQ' && Number(userAns) === Number(q.correctIndex)) newScore += Number(q.points);
                        else if (q.type === 'FIB' && String(userAns).trim().toLowerCase() === String(q.correctAnswer).trim().toLowerCase()) newScore += Number(q.points);
                        else if (q.type === 'MATCH') {
                             let allCorrect = true;
                             if(!userAns || typeof userAns !== 'object') allCorrect = false;
                             else { q.matchPairs.forEach((pair, pIdx) => { if (String(userAns[pIdx]).trim() !== String(pair.right).trim()) allCorrect = false; }); }
                             if (allCorrect) newScore += Number(q.points);
                        }
                    }
                });

                // 1. ALWAYS Update Submission (So student history is correct)
                await batchMgr.add((batch) => { batch.update(subDoc.ref, { score: newScore }); });
                
                // 2. CONDITIONALLY Update User
                // Only if quiz is processed AND NOT ARCHIVED
                if (isAlreadyProcessed && !isArchived) {
                    const scoreDiff = newScore - oldScore;
                    if (scoreDiff !== 0) {
                        const userRef = db.collection('users').doc(subData.userId);
                        await batchMgr.add((batch) => { 
                            batch.update(userRef, { totalPoints: admin.firestore.FieldValue.increment(scoreDiff) }); 
                        });
                    }
                }
             }
        }

        await batchMgr.commit();
        return res.status(200).json({ success: true, message: "Quiz updated successfully" });
    }

    // 🟢 NEW OPERATION: GET PENDING USERS ---
    else if (op === 'GET_PENDING_USERS') {
        const { quizId } = data;

        // 1. Fetch ALL Users and ALL Submissions for this quiz
        // Note: For <500 users, this is performant. For >1000, consider pagination or aggregated counters.
        const [usersSnap, subsSnap] = await Promise.all([
            db.collection('users').get(),
            db.collection('submissions').where('quizId', '==', quizId).get()
        ]);

        // 2. Create a Set of emails that HAVE submitted (COMPLETED status)
        const submittedEmails = new Set();
        subsSnap.forEach(doc => {
            const d = doc.data();
            if (d.status === 'COMPLETED' && d.email) {
                submittedEmails.add(d.email);
            }
        });

        // 3. Filter: All Users - Submitted Users
        const pending = [];
        usersSnap.forEach(doc => {
            const uData = doc.data();
            // Ensure user has an email and is NOT in the submitted set
            if (uData.email && !submittedEmails.has(uData.email)) {
                pending.push({
                    uid: doc.id,
                    email: uData.email,
                    name: uData.email.split('@')[0] // Simple name derivation
                });
            }
        });

        // Sort alphabetically by email for easier reading
        pending.sort((a, b) => a.email.localeCompare(b.email));

        return res.status(200).json({ pending });
    }

    // --- GET DETAILS ---
    else if (op === 'GET_DETAILS') {
        const { quizId } = data;
        const quizDoc = await db.collection('quizzes').doc(quizId).get();
        if (!quizDoc.exists) return res.status(404).json({ error: "Quiz not found" });

        const qSnap = await db.collection('quizzes').doc(quizId).collection('questions').get();
        const questions = qSnap.docs
            .map(doc => ({ id: doc.id, ...doc.data() }))
            .sort((a,b) => (a.index ?? 0) - (b.index ?? 0) || a.id.localeCompare(b.id));

        return res.status(200).json({ meta: quizDoc.data(), questions });
    }

    else if (op === 'DELETE') {
        await db.collection('quizzes').doc(data.quizId).delete();
        return res.status(200).json({ success: true });
    }
    else {
        return res.status(400).json({ error: "Invalid Operation (op)" });
    }

  } catch (error) {
    console.error("Quiz Ops Error:", error);
    return res.status(500).json({ error: error.message });
  }
};

module.exports = allowCors(handler);