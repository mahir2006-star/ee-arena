const admin = require('firebase-admin');
const allowCors = require('../../utils/cors'); // Adjust path to your cors helper

// 🔒 SECURITY: List of Allowed Admins
const ALLOWED_ADMINS = [
    'mahirj23@iitk.ac.in', 
    'imon@iitk.ac.in'
];

const handler = async (req, res) => {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method Not Allowed' });

  try {
    // 1. Initialize Firebase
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

    // 2. 🔒 Admin Check
    if (!userId) return res.status(401).json({ error: 'Unauthorized' });
    const userRecord = await admin.auth().getUser(userId);
    if (!ALLOWED_ADMINS.includes(userRecord.email)) {
        return res.status(403).json({ error: 'Access Denied: You are not an admin.' });
    }

    const quizRef = db.collection('quizzes').doc(quizId);
    const quizDoc = await quizRef.get();
    
    if (!quizDoc.exists) return res.status(404).json({ error: 'Quiz not found' });
    
    // Check if points were already processed (awarded to students)
    const isAlreadyProcessed = quizDoc.data().processed === true;

    // 3. 🕒 Date Parsing (Safe for UTC Strings)
    const visibleAtDate = new Date(meta.visibleAt);
    const expiryDate = new Date(meta.expiry);

    if (isNaN(visibleAtDate.getTime()) || isNaN(expiryDate.getTime())) {
        return res.status(400).json({ error: "Invalid Date Format received." });
    }

    const batch = db.batch();

    // 4. Update Main Quiz Data
    batch.update(quizRef, {
      title: meta.title,
      topic: meta.topic,
      duration: Number(meta.duration),
      visibleAt: admin.firestore.Timestamp.fromDate(visibleAtDate),
      expiryDate: admin.firestore.Timestamp.fromDate(expiryDate),
      totalPoints: questions.reduce((sum, q) => sum + (Number(q.points)||0), 0)
    });

    // 5. Update Questions (Overwrite them)
    questions.forEach(q => {
      const qRef = quizRef.collection('questions').doc(q.id);
      // We use set with {merge: true} to update fields without deleting sub-collections (if any)
      batch.set(qRef, { ...q, points: Number(q.points) }, { merge: true });
    });

    // 6. ⚡ REGRADE LOGIC (The Heavy Lifting)
    if (shouldRegrade) {
        console.log(`Starting regrade for Quiz ${quizId}...`);
        
        // Fetch all submissions for this quiz
        const subsSnap = await db.collection('submissions').where("quizId", "==", quizId).get();
        
        subsSnap.docs.forEach(subDoc => {
            const subData = subDoc.data();
            const oldScore = subData.score || 0;
            let newScore = 0;
            const userAnswers = subData.answers || {};

            // Re-calculate Score against NEW questions
            questions.forEach((q, idx) => {
                const userAns = userAnswers[idx];
                
                // Skip unanswered questions
                if (userAns !== undefined && userAns !== null && userAns !== "") {
                    // MCQ Check
                    if (q.type === 'MCQ' && Number(userAns) === Number(q.correctIndex)) {
                        newScore += Number(q.points);
                    } 
                    // FIB Check (Trimmed & Lowercase)
                    else if (q.type === 'FIB') {
                        const safeUser = String(userAns).trim().toLowerCase();
                        const safeCorrect = String(q.correctAnswer).trim().toLowerCase();
                        if (safeUser === safeCorrect) newScore += Number(q.points);
                    }
                    // MATCH Check
                    else if (q.type === 'MATCH') {
                        let allCorrect = true;
                        if(!userAns || typeof userAns !== 'object') allCorrect = false;
                        else {
                            q.matchPairs.forEach((pair, pairIdx) => {
                                // Compare user's match for left side (pairIdx) against correct right side
                                if (String(userAns[pairIdx]).trim() !== String(pair.right).trim()) {
                                    allCorrect = false;
                                }
                            });
                        }
                        if (allCorrect) newScore += Number(q.points);
                    }
                }
            });

            // Update the Submission Document
            batch.update(subDoc.ref, { score: newScore });

            // CRITICAL: If XP was already awarded, apply the Delta
            if (isAlreadyProcessed) {
                const scoreDiff = newScore - oldScore;
                if (scoreDiff !== 0) {
                    const userRef = db.collection('users').doc(subData.userId);
                    // Atomic increment/decrement to prevent race conditions
                    batch.update(userRef, {
                        totalXP: admin.firestore.FieldValue.increment(scoreDiff)
                    });
                }
            }
        });
    }

    // 7. Commit everything in one go
    await batch.commit();
    
    return res.status(200).json({ success: true, message: "Quiz updated successfully" });

  } catch (error) {
    console.error("Edit Quiz Error:", error);
    return res.status(500).json({ error: error.message });
  }
};

module.exports = allowCors(handler);