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

      // --- FIX: FORCE IST TIMEZONE CALCULATION ---
      const now = new Date(); 
      const lastActive = data.lastActiveDate ? new Date(data.lastActiveDate) : new Date(0);

      // IST Offset: +5 hours 30 minutes 
      const IST_OFFSET = 5.5 * 60 * 60 * 1000;

      // 1. Shift both times to IST
      const nowIST = new Date(now.getTime() + IST_OFFSET);
      const lastActiveIST = new Date(lastActive.getTime() + IST_OFFSET);

      // 2. Normalize to "Midnight" (00:00:00) using UTC methods
      // (This effectively strips the time component while keeping the IST date)
      const todayMidnight = Date.UTC(nowIST.getUTCFullYear(), nowIST.getUTCMonth(), nowIST.getUTCDate());
      const lastMidnight = Date.UTC(lastActiveIST.getUTCFullYear(), lastActiveIST.getUTCMonth(), lastActiveIST.getUTCDate());
      
      // 3. Calculate difference in Days
      const oneDayMillis = 1000 * 60 * 60 * 24;
      const diffDays = Math.round((todayMidnight - lastMidnight) / oneDayMillis);

      if (diffDays === 0) throw new Error("ALREADY_SAFE"); 
      if (currentShields < 1) throw new Error("INSUFFICIENT_FUNDS");

      // LOGIC: 2 means you missed ONE day (Yesterday).
      // diffDays = 1 means you played yesterday (Safe).
      if (diffDays !== 2 || archivedStreak <= 0) {
        if (diffDays === 1) throw new Error("STREAK_ACTIVE"); 
        throw new Error("SHIELD_NOT_APPLICABLE");
      }

      // Restore Streak
      transaction.update(userRef, {
        streakShields: currentShields - 1,
        currentStreak: archivedStreak,
        maxStreak: Math.max(archivedStreak, data.maxStreak || 0),
        archivedStreak: 0,
        lastActiveDate: now.toISOString() // Save actual Server Time
      });
    });

    return res.status(200).json({ success: true, message: "Streak Restored!" });

  } catch (error) {
    console.error("Shield Error:", error.message);
    if (error.message === "ALREADY_SAFE") return res.status(400).json({ error: "You are already safe today!" });
    if (error.message === "STREAK_ACTIVE") return res.status(400).json({ error: "Your streak is already active!" });
    if (error.message === "INSUFFICIENT_FUNDS") return res.status(400).json({ error: "No shields left." });
    if (error.message === "SHIELD_NOT_APPLICABLE") return res.status(400).json({ error: "Shield can only be used for yesterday's missed streak." });
    return res.status(500).json({ error: "Internal Server Error" });
  }
};

module.exports = allowCors(handler);