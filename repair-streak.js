const admin = require('firebase-admin');
const serviceAccount = require('./service-account.json'); // path to your key

admin.initializeApp({
  credential: admin.credential.cert(serviceAccount)
});

const db = admin.firestore();

async function runRepair() {
  console.log("🔍 Starting Scan for Unjustly Reset Users...");
  
  // 1. Get all users who have lost a streak recently
  const snapshot = await db.collection('users')
    .where('currentStreak', '==', 0)
    .where('archivedStreak', '>', 0)
    .get();

  if (snapshot.empty) {
    console.log("✅ No users found with 0 streak but archived data.");
    return;
  }

  const batch = db.batch();
  let restoreCount = 0;
  
  // The Date we want to check for: FRIDAY, JAN 9 (IST)
  // We check if their last activity falls on this "Day" in India
  const IST_OFFSET = 5.5 * 60 * 60 * 1000;

  snapshot.forEach(doc => {
    const data = doc.data();
    if (!data.lastActiveDate) return;

    // Convert stored UTC to IST
    const lastActiveUTC = new Date(data.lastActiveDate);
    const lastActiveIST = new Date(lastActiveUTC.getTime() + IST_OFFSET);

    // Check: Was this activity on Friday the 9th?
    // (Month is 0-indexed, so 0 is Jan)
    const isFriday = lastActiveIST.getDate() === 9 && lastActiveIST.getMonth() === 0 && lastActiveIST.getFullYear() === 2026;

    if (isFriday) {
      console.log(`Pardon Granted for: ${doc.id} | Last Active (IST): ${lastActiveIST.toLocaleString()}`);
      
      // RESTORE THEM
      const docRef = db.collection('users').doc(doc.id);
      batch.update(docRef, {
        currentStreak: data.archivedStreak, // Give back the streak
        archivedStreak: 0,                 // Clear the archive
        // We do NOT update lastActiveDate (preserve history)
      });
      restoreCount++;
    }
  });

  if (restoreCount > 0) {
    await batch.commit();
    console.log(`\n🎉 SUCCESSFULLY RESTORED ${restoreCount} USERS!`);
  } else {
    console.log("\n👍 No users matched the repair criteria (Everyone seems fine).");
  }
}

runRepair();