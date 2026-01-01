// src/firebase.ts
import { initializeApp } from "firebase/app";
import { getAuth } from "firebase/auth";
import { getFirestore } from "firebase/firestore";
import { getStorage } from "firebase/storage";
// PASTE YOUR KEYS HERE (The ones you copied from Step 1)
// For Firebase JS SDK v7.20.0 and later, measurementId is optional
const firebaseConfig = {
  apiKey: "AIzaSyDZDZ9i4yxTABuhS_6YdtoLsyCu-TlB3ps",
  authDomain: "ee-arena.firebaseapp.com",
  projectId: "ee-arena",
  storageBucket: "ee-arena.firebasestorage.app",
  messagingSenderId: "289829248102",
  appId: "1:289829248102:web:9720e2313987e38d24a1a7",
  measurementId: "G-Z37QFBL7YH"
};

// Initialize the connection
const app = initializeApp(firebaseConfig);

// Export the tools so our pages can use them
export const auth = getAuth(app);
export const db = getFirestore(app);
export const storage = getStorage(app);