// api/register.js
const admin = require('firebase-admin');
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

const handler = async (req, res) => {
  if (req.method !== 'POST') {
    return res.status(405).send({ message: 'Only POST requests allowed' });
  }

  const { email, password } = req.body;

  // 2. 🔒 STRICT DOMAIN VALIDATION
  if (!email || !email.endsWith('@iitk.ac.in')) {
    return res.status(403).json({ error: 'Access Denied: @iitk.ac.in email required.' });
  }

  // 3. 🔒 PASSWORD COMPLEXITY CHECK (New!)
  // Rules: At least 6 chars, 1 Uppercase, 1 Lowercase, 1 Special Char
  const strongPasswordRegex = /^(?=.*[a-z])(?=.*[A-Z])(?=.*[^a-zA-Z0-9]).{6,}$/;
  
  if (!password || !strongPasswordRegex.test(password)) {
    return res.status(400).json({ 
      error: 'Password weak! Must have 1 Uppercase, 1 Lowercase, 1 Special Char.' 
    });
  }

  try {
    // 4. Create the user
    // We strictly set emailVerified: false so the Frontend triggers the SMTP email
    const userRecord = await admin.auth().createUser({
      email: email,
      password: password,
      emailVerified: false,
      disabled: false,
    });

    return res.status(200).json({ message: 'Success', uid: userRecord.uid });

  } catch (error) {
    console.error('Error creating new user:', error);
    
    // Check if user already exists to give a cleaner error
    if (error.code === 'auth/email-already-exists') {
      return res.status(409).json({ error: 'This email is already registered.' });
    }
    
    return res.status(500).json({ error: error.message });
  }
};
module.exports=allowCors(handler);