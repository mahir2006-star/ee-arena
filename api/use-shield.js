const admin = require('firebase-admin');
const allowCors = require('./utils/cors');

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

const handler = async (req, res) => {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method Not Allowed' });

  // 1. 🔒 SECURITY
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'Unauthorized' });
  }
  const token = authHeader.split('Bearer ')[1];

  try {
    const decodedToken = await admin.auth().verifyIdToken(token);
    const userId = decodedToken.uid; 

    const userRef = db.collection('users').doc(userId);

    await db.runTransaction(async (transaction) => {
      const userDoc = await transaction.get(userRef);
      if (!userDoc.exists) throw new Error("USER_NOT_FOUND");

      const data = userDoc.data();
      const currentShields = data.streakShields || 0;
      const archivedStreak = data.archivedStreak || 0; 

      // 2. 📅 STRICT DATE MATH
      const now = new Date();
      const lastActive = data.lastActiveDate ? new Date(data.lastActiveDate) : new Date(0);

      const todayDate = new Date(now.getFullYear(), now.getMonth(), now.getDate());
      const lastDate = new Date(lastActive.getFullYear(), lastActive.getMonth(), lastActive.getDate());
      
      const oneDayMillis = 1000 * 60 * 60 * 24;
      const diffDays = Math.round((todayDate - lastDate) / oneDayMillis);

      // --- STRICT VALIDATION RULES ---
      
      if (diffDays === 0) {
        throw new Error("ALREADY_SAFE"); 
      }
      
      if (currentShields < 1) {
        throw new Error("INSUFFICIENT_FUNDS");
      }

      // 🔴 REJECT IF NOT A RESTORE SCENARIO
      // If Gap is 1 (Consecutive), user should play, not shield.
      // If Gap > 2, it's too late.
      // If no archivedStreak, nothing to restore.
      if (diffDays !== 2 || archivedStreak <= 0) {
        throw new Error("SHIELD_NOT_APPLICABLE");
      }

      // 3. ✅ EXECUTE RESTORE
      // Restore to the archived value. 
      // Note: We do NOT add +1 here. They pay to get the streak back, then they play today to add +1.
      const newStreak = archivedStreak; 

      transaction.update(userRef, {
        streakShields: currentShields - 1,
        currentStreak: newStreak,
        maxStreak: Math.max(newStreak, data.maxStreak || 0),
        archivedStreak: 0, // Clear archive
        lastActiveDate: now.toISOString() 
      });
    });

    return res.status(200).json({ success: true, message: "Streak Restored!" });

  } catch (error) {
    console.error("Shield Error:", error.message);

    if (error.message === "ALREADY_SAFE") {
      return res.status(400).json({ error: "You are already safe today!" });
    }
    if (error.message === "INSUFFICIENT_FUNDS") {
      return res.status(400).json({ error: "You don't have any shields left." });
    }
    if (error.message === "SHIELD_NOT_APPLICABLE") {
      return res.status(400).json({ error: "Shields can only be used to restore a streak missed yesterday." });
    }
    return res.status(500).json({ error: "Internal Server Error" });
  }
};

module.exports = allowCors(handler);