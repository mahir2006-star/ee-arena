const admin = require('firebase-admin');

// 1. Load your credentials
// Make sure 'service-account.json' is in the same folder
const serviceAccount = require('./service-account.json');

admin.initializeApp({
  credential: admin.credential.cert(serviceAccount)
});

const auditUsers = async () => {
  console.log("🔍 Scanning user base... this may take a moment.");
  
  let unverifiedCount = 0;
  let totalUsers = 0;
  let nextPageToken;
  const unverifiedEmails = [];

  try {
    // Loop through all users (Firebase sends them in batches of 1000)
    do {
      const listUsersResult = await admin.auth().listUsers(1000, nextPageToken);
      
      listUsersResult.users.forEach((userRecord) => {
        totalUsers++;
        
        if (!userRecord.emailVerified) {
          unverifiedCount++;
          if (userRecord.email) {
            unverifiedEmails.push(userRecord.email);
          }
        }
      });

      // Get the token for the next batch (if any)
      nextPageToken = listUsersResult.pageToken;
      
    } while (nextPageToken);

    // --- PRINT RESULTS ---
    console.log("\n==============================");
    console.log("📊 AUDIT REPORT");
    console.log("==============================");
    console.log(`Total Users:      ${totalUsers}`);
    console.log(`✅ Verified:      ${totalUsers - unverifiedCount}`);
    console.log(`❌ Unverified:    ${unverifiedCount}`);
    console.log("==============================\n");

    if (unverifiedCount > 0) {
      console.log("List of Unverified Emails:");
      unverifiedEmails.forEach(email => console.log(` - ${email}`));
    } else {
      console.log("🎉 Great! Everyone is verified.");
    }

  } catch (error) {
    console.error("Error listing users:", error);
  } finally {
    process.exit();
  }
};

auditUsers();