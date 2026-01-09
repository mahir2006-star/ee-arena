const admin = require('firebase-admin');
const XLSX = require('xlsx');
const fs = require('fs');

// 1. SETUP: Initialize Firebase
// Replace with path to your service account key
const serviceAccount = require('./service-account.json');

admin.initializeApp({
  credential: admin.credential.cert(serviceAccount)
});

// CONFIGURATION
const EXCEL_FILE_PATH = 'course_list.xlsx'; // Your master excel file
const EMAIL_COLUMN_NAME = 'Email';          // The specific header name in your Excel sheet
const OUTPUT_FILE = 'missing_students.csv';

async function main() {
  try {
    console.log('--- STARTING ---');

    // STEP 1: Fetch all Registered Users from Firebase Auth
    // (This is reliable because it checks who actually created an account)
    console.log('Fetching registered users from Firebase...');
    const registeredEmails = new Set();
    
    let nextPageToken;
    do {
      const listUsersResult = await admin.auth().listUsers(1000, nextPageToken);
      listUsersResult.users.forEach((userRecord) => {
        if (userRecord.email) {
          registeredEmails.add(userRecord.email.toLowerCase().trim());
        }
      });
      nextPageToken = listUsersResult.pageToken;
    } while (nextPageToken);

    console.log(`Found ${registeredEmails.size} registered users in Firebase.`);

    // STEP 2: Read the Excel File (Master List)
    console.log('Reading Excel file...');
    const workbook = XLSX.readFile(EXCEL_FILE_PATH);
    const sheetName = workbook.SheetNames[0]; // Assumes data is on the first sheet
    const sheet = workbook.Sheets[sheetName];
    
    // Convert sheet to JSON array
    const courseData = XLSX.utils.sheet_to_json(sheet);
    
    if (!courseData.length) {
      throw new Error("Excel sheet appears empty!");
    }

    // Check if column exists
    if (!courseData[0].hasOwnProperty(EMAIL_COLUMN_NAME)) {
      throw new Error(`Column "${EMAIL_COLUMN_NAME}" not found in Excel. Found headers: ${Object.keys(courseData[0]).join(', ')}`);
    }

    // STEP 3: Find the Missing Students
    const missingStudents = [];

    courseData.forEach(row => {
      const email = row[EMAIL_COLUMN_NAME];
      
      if (email) {
        const normalizedEmail = email.toString().toLowerCase().trim();
        
        // If this email is NOT in our Firebase Set, add to missing list
        if (!registeredEmails.has(normalizedEmail)) {
          missingStudents.push(row); // Keep the whole row so you have names/Roll Nos
        }
      }
    });

    console.log(`Analysis Complete: ${missingStudents.length} students have NOT registered.`);

    // STEP 4: Generate CSV
    if (missingStudents.length > 0) {
      // Create CSV Header based on keys in the first row
      const headers = Object.keys(missingStudents[0]).join(',');
      
      // Create CSV Rows
      const rows = missingStudents.map(student => {
        return Object.values(student).map(val => `"${val}"`).join(',');
      });

      const csvContent = `${headers}\n${rows.join('\n')}`;
      
      fs.writeFileSync(OUTPUT_FILE, csvContent);
      console.log(`\nSUCCESS: List saved to "${OUTPUT_FILE}"`);
    } else {
      console.log("\nGreat news! Everyone is registered.");
    }

  } catch (error) {
    console.error('Error:', error);
  } finally {
    process.exit();
  }
}

main();