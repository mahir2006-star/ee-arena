const admin = require('firebase-admin');
const allowCors = require('../utils/cors');
const ALLOWED_ADMINS = JSON.parse(process.env.ALLOWED_ADMINS || "[]");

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
    const { userId, quizId, meta, questions, shouldRegrade } = req.body;

    const userRecord = await admin.auth().getUser(userId);
    if (!ALLOWED_ADMINS.includes(userRecord.email)) return res.status(403).json({ error: 'Unauthorized' });

    const quizRef = db.collection('quizzes').doc(quizId);
    const quizDoc = await quizRef.get();
    
    // Check if points were already processed
    const isAlreadyProcessed = quizDoc.data().processed === true;

    const batch = db.batch();

    // 1. Update Meta (Do NOT change 'processed' status)
    batch.update(quizRef, {
      title: meta.title,
      topic: meta.topic,
      duration: Number(meta.duration),
      visibleAt: admin.firestore.Timestamp.fromDate(new Date(meta.visibleAt)),
      expiryDate: admin.firestore.Timestamp.fromDate(new Date(meta.expiry)),
      totalPoints: questions.reduce((sum, q) => sum + (Number(q.points)||0), 0)
    });

    // 2. Update Questions
    questions.forEach(q => {
      const qRef = quizRef.collection('questions').doc(q.id);
      batch.set(qRef, { ...q, points: Number(q.points) }, { merge: true });
    });

    // 3. Regrade Logic
    if (shouldRegrade) {
        const subsSnap = await db.collection('submissions').where("quizId", "==", quizId).get();
        
        subsSnap.docs.forEach(subDoc => {
            const subData = subDoc.data();
            const oldScore = subData.score || 0;
            let newScore = 0;
            const userAnswers = subData.answers || {};

            questions.forEach((q, idx) => {
                const userAns = userAnswers[idx];
                
                // STRICT CHECK: Ensure answer is not null/undefined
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
            batch.update(subDoc.ref, { score: newScore });

            // CRITICAL: If XP was already awarded, apply the difference (Delta)
            if (isAlreadyProcessed) {
                const scoreDiff = newScore - oldScore;
                if (scoreDiff !== 0) {
                    const userRef = db.collection('users').doc(subData.userId);
                    batch.update(userRef, {
                        totalXP: admin.firestore.FieldValue.increment(scoreDiff)
                    });
                }
            }
        });
    }

    await batch.commit();
    return res.status(200).json({ success: true, message: "Updated" });

  } catch (error) {
    return res.status(500).json({ error: error.message });
  }
};
module.exports=allowCors(handler);