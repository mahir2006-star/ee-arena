const admin = require('firebase-admin');

// 1. Load your credentials
const serviceAccount = require('./service-account.json');

if (!admin.apps.length) {
  admin.initializeApp({
    credential: admin.credential.cert(serviceAccount)
  });
}

const verifyUser = async (emailOrUid) => {
  try {
    let userRecord;

    // Check if input is Email or UID
    if (emailOrUid.includes('@')) {
      userRecord = await admin.auth().getUserByEmail(emailOrUid);
    } else {
      userRecord = await admin.auth().getUser(emailOrUid);
    }

    // 2. The Magic Line: Force Verify
    await admin.auth().updateUser(userRecord.uid, {
      emailVerified: true
    });

    console.log(`✅ Success! User ${userRecord.email} is now VERIFIED.`);
    process.exit();

  } catch (error) {
    console.error("❌ Error:", error.message);
    process.exit(1);
  }
};

// 3. Get the email/UID from command line
const target = process.argv[2];

if (!target) {
  console.log("Usage: node manual-verify.js <email_or_uid>");
} else {
  verifyUser(target);
}