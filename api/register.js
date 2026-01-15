const admin = require('firebase-admin');
const nodemailer = require('nodemailer'); // 🟢 Added
const allowCors = require('./utils/cors');

// 1. Initialize Firebase Admin
if (!admin.apps.length) {
  admin.initializeApp({
    credential: admin.credential.cert({
      projectId: process.env.FIREBASE_PROJECT_ID,
      clientEmail: process.env.FIREBASE_CLIENT_EMAIL,
      privateKey: process.env.FIREBASE_PRIVATE_KEY 
        ? process.env.FIREBASE_PRIVATE_KEY.replace(/\\n/g, '\n') 
        : undefined,
    }),
  });
}

// Initialize Firestore
const db = admin.firestore();

// 🟢 2. SETUP NODEMAILER (Uses your IITK Gmail)
const transporter = nodemailer.createTransport({
  service: 'gmail',
  auth: {
    user: process.env.IITK_USERNAME, 
    pass: process.env.IITK_PASSWORD 
  }
});

const handler = async (req, res) => {
  if (req.method !== 'POST') {
    return res.status(405).send({ message: 'Only POST requests allowed' });
  }

  const { email, password } = req.body;

  // 3. 🔒 STRICT DOMAIN VALIDATION
  if (!email || !email.endsWith('@iitk.ac.in')) {
    return res.status(403).json({ error: 'Access Denied: @iitk.ac.in email required.' });
  }

  // 4. 🔒 PASSWORD COMPLEXITY CHECK
  const strongPasswordRegex = /^(?=.*[a-z])(?=.*[A-Z])(?=.*[^a-zA-Z0-9]).{6,}$/;
  
  if (!password || !strongPasswordRegex.test(password)) {
    return res.status(400).json({ 
      error: 'Password weak! Must have 1 Uppercase, 1 Lowercase, 1 Special Char.' 
    });
  }

  try {
    // 5. Create the user in Authentication
    const userRecord = await admin.auth().createUser({
      email: email,
      password: password,
      emailVerified: false,
      disabled: false,
    });

    // 6. ✅ CREATE FIRESTORE PROFILE
    await db.collection('users').doc(userRecord.uid).set({
      uid: userRecord.uid,
      email: email,
      totalPoints: 0,
      
      // Streak Data
      currentStreak: 0,
      maxStreak: 0,       
      archivedStreak: 0, 
      streakShields: 3,    
      // Dates
      lastActiveDate: new Date().toISOString(),
      createdAt: new Date().toISOString()
    });

    // 🟢 7. SEND CUSTOM VERIFICATION EMAIL
    try {
        // Generates a secure link specific to this user
        const link = await admin.auth().generateEmailVerificationLink(email, {
            // This is where they land after clicking "Verify". Change if your URL is different.
            url: 'https://ee-arena.vercel.app' 
        });

        await transporter.sendMail({
            from: `"EE Arena Admin" <${process.env.IITK_USERNAME}>`,
            to: email,
            subject: "Verify your EE Arena Account",
            html: `
            <div style="font-family: sans-serif; padding: 20px; border: 1px solid #e0e0e0; border-radius: 8px;">
                <h2 style="color: #0070f3;">Welcome to EE Arena! ⚡</h2>
                <p>Hello,</p>
                <p>Please verify your IITK email address to start competing.</p>
                <br>
                <a href="${link}" style="background-color: #0070f3; color: white; padding: 12px 24px; text-decoration: none; border-radius: 5px; font-weight: bold;">Verify Email Now</a>
                <br><br>
                <p style="font-size: 12px; color: #666;">If you did not create this account, please ignore this email.</p>
            </div>
            `
        });
        console.log(`Verification email sent to ${email}`);
    } catch (mailError) {
        console.error("Verification Email Failed:", mailError);
        // We log the error but do NOT crash. The user is created and can request a new link later if needed.
    }

    return res.status(200).json({ message: 'Success', uid: userRecord.uid });

  } catch (error) {
    console.error('Error creating new user:', error);
    
    // Check if user already exists
    if (error.code === 'auth/email-already-exists') {
      return res.status(409).json({ error: 'This email is already registered.' });
    }
    
    return res.status(500).json({ error: error.message });
  }
};

module.exports = allowCors(handler);