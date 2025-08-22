const express = require('express');
const multer = require('multer');
const path = require('path');
const mysql = require('mysql2');
const nodemailer = require('nodemailer');
const cors = require('cors');
require('dotenv').config();

const app = express();
const PORT = process.env.PORT || 3030;

// Middleware
// Enhanced CORS configuration
app.use(cors({
  origin: 'http://localhost:3030', // Your specific origin
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization']
}));
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(express.static('public')); // This serves your HTML, CSS, JS files
app.use('/uploads', express.static('uploads')); // This serves uploaded images

// Database connection
const db = mysql.createConnection({
  host: process.env.DB_HOST || 'localhost',
  user: process.env.DB_USER || 'root',
  password: process.env.DB_PASSWORD || '',
  database: process.env.DB_NAME || 'user_management'
});

db.connect((err) => {
  if (err) {
    console.error('Database connection failed: ' + err.stack);
    return;
  }
  console.log('Connected to database.');
});

// Create users table if it doesn't exist
const createTableQuery = `
  CREATE TABLE IF NOT EXISTS users (
    id INT AUTO_INCREMENT PRIMARY KEY,
    name VARCHAR(255) NOT NULL,
    email VARCHAR(255) UNIQUE NOT NULL,
    phone VARCHAR(20) NOT NULL,
    profilePicture VARCHAR(255),
    emailVerified BOOLEAN DEFAULT FALSE,
    verificationToken VARCHAR(255),
    createdAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP
  )
`;

db.query(createTableQuery, (err) => {
  if (err) {
    console.error('Error creating table: ' + err.message);
  } else {
    console.log('Users table ready');
  }
});

// Multer configuration for file uploads
const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    cb(null, 'uploads/');
  },
  filename: (req, file, cb) => {
    const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1E9);
    cb(null, uniqueSuffix + path.extname(file.originalname));
  }
});

const upload = multer({ 
  storage: storage,
  limits: {
    fileSize: 5 * 1024 * 1024 // 5MB limit
  },
  fileFilter: (req, file, cb) => {
    if (file.mimetype.startsWith('image/')) {
      cb(null, true);
    } else {
      cb(new Error('Only image files are allowed!'), false);
    }
  }
});

// Nodemailer configuration
const transporter = nodemailer.createTransport({
  service: 'gmail',
  auth: {
    user: process.env.EMAIL_USER,
    pass: process.env.EMAIL_APP_PASSWORD
  }
});

// Test email connection on server start
transporter.verify((error, success) => {
  if (error) {
    console.error('Email connection error:', error);
  } else {
    console.log('Email server is ready to send messages');
  }
});

// API Routes

// Get all users
app.get('/api/users', (req, res) => {
  const query = 'SELECT id, name, email, phone, profilePicture FROM users';
  db.query(query, (err, results) => {
    if (err) {
      return res.status(500).json({ error: err.message });
    }
    res.json(results);
  });
});

// Get single user
app.get('/api/users/:id', (req, res) => {
  const query = 'SELECT id, name, email, phone, profilePicture FROM users WHERE id = ?';
  db.query(query, [req.params.id], (err, results) => {
    if (err) {
      return res.status(500).json({ error: err.message });
    }
    if (results.length === 0) {
      return res.status(404).json({ error: 'User not found' });
    }
    res.json(results[0]);
  });
});

// Create new user
app.post('/api/users', upload.single('profilePicture'), async (req, res) => {
  const { name, email, phone } = req.body;
  const profilePicture = req.file ? req.file.filename : null;
  const verificationToken = require('crypto').randomBytes(32).toString('hex');

  try {
    // Check if email already exists
    const checkEmailQuery = 'SELECT id FROM users WHERE email = ?';
    db.query(checkEmailQuery, [email], async (err, results) => {
      if (err) {
        return res.status(500).json({ error: err.message });
      }
      
      if (results.length > 0) {
        return res.status(400).json({ error: 'Email already registered' });
      }

      // Insert new user
      const insertQuery = 'INSERT INTO users (name, email, phone, profilePicture, verificationToken) VALUES (?, ?, ?, ?, ?)';
      db.query(insertQuery, [name, email, phone, profilePicture, verificationToken], (err, results) => {
        if (err) {
          return res.status(500).json({ error: err.message });
        }

        // Send confirmation email
        const mailOptions = {
          from: process.env.EMAIL_USER,
          to: email,
          subject: 'Registration Successful',
          html: `
            <h2>Welcome to our platform, ${name}!</h2>
            <p>Your registration was successful. Here are your details:</p>
            <ul>
              <li>Name: ${name}</li>
              <li>Email: ${email}</li>
              <li>Phone: ${phone}</li>
            </ul>
            <p>Thank you for joining us!</p>
          `
        };

        transporter.sendMail(mailOptions, (error, info) => {
          if (error) {
            console.error('Error sending email:', error);
          } else {
            console.log('Email sent:', info.response);
          }
        });

        res.status(201).json({ 
          message: 'User created successfully', 
          userId: results.insertId 
        });
      });
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Update user
app.put('/api/users/:id', (req, res) => {
  const { name, email, phone } = req.body;
  const query = 'UPDATE users SET name = ?, email = ?, phone = ? WHERE id = ?';
  
  db.query(query, [name, email, phone, req.params.id], (err, results) => {
    if (err) {
      return res.status(500).json({ error: err.message });
    }
    if (results.affectedRows === 0) {
      return res.status(404).json({ error: 'User not found' });
    }
    res.json({ message: 'User updated successfully' });
  });
});

// Delete user
app.delete('/api/users/:id', (req, res) => {
  // First get user to delete their profile picture
  const getQuery = 'SELECT profilePicture FROM users WHERE id = ?';
  db.query(getQuery, [req.params.id], (err, results) => {
    if (err) {
      return res.status(500).json({ error: err.message });
    }
    
    if (results.length > 0 && results[0].profilePicture) {
      const fs = require('fs');
      const filePath = path.join(__dirname, 'uploads', results[0].profilePicture);
      fs.unlink(filePath, (err) => {
        if (err) console.error('Error deleting file:', err);
      });
    }

    // Then delete the user
    const deleteQuery = 'DELETE FROM users WHERE id = ?';
    db.query(deleteQuery, [req.params.id], (err, results) => {
      if (err) {
        return res.status(500).json({ error: err.message });
      }
      if (results.affectedRows === 0) {
        return res.status(404).json({ error: 'User not found' });
      }
      res.json({ message: 'User deleted successfully' });
    });
  });
});

// Serve the main page 
app.get('/', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

// Error handling middleware
app.use((error, req, res, next) => {
  if (error instanceof multer.MulterError) {
    if (error.code === 'LIMIT_FILE_SIZE') {
      return res.status(400).json({ error: 'File too large' });
    }
  }
  res.status(500).json({ error: error.message });
});

app.listen(PORT, () => {
  console.log(`Server running on port ${PORT}`);
  console.log(`Open http://localhost:${PORT} in your browser`);
});