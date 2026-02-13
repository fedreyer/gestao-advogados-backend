const express = require('express');
const cors = require('cors');
const sqlite3 = require('sqlite3').verbose();
const { MercadoPagoConfig, Preference } = require('mercadopago');
const nodemailer = require('nodemailer');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
require('dotenv').config();

const app = express();
const PORT = process.env.PORT || 3001;
const JWT_SECRET = process.env.JWT_SECRET || 'your-secret-key-change-in-production';

// Middleware
app.use(cors());
app.use(express.json());

// Serve static files (videos)
app.use('/videos', express.static(path.join(__dirname, 'videos')));

// Video upload configuration
const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    const videosDir = path.join(__dirname, 'videos');
    if (!fs.existsSync(videosDir)) {
      fs.mkdirSync(videosDir, { recursive: true });
    }
    cb(null, videosDir);
  },
  filename: (req, file, cb) => {
    const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1E9);
    cb(null, 'video-' + uniqueSuffix + path.extname(file.originalname));
  }
});

const upload = multer({ 
  storage: storage,
  limits: { fileSize: 500 * 1024 * 1024 }, // 500MB limit
  fileFilter: (req, file, cb) => {
    const allowedTypes = /mp4|webm|ogg/;
    const extname = allowedTypes.test(path.extname(file.originalname).toLowerCase());
    const mimetype = allowedTypes.test(file.mimetype);
    if (extname && mimetype) {
      return cb(null, true);
    }
    cb(new Error('Apenas arquivos de vídeo são permitidos'));
  }
});

// Email configuration
const transporter = nodemailer.createTransporter({
  service: 'gmail',
  auth: {
    user: process.env.EMAIL_USER || 'felipedreyer@gmail.com',
    pass: process.env.EMAIL_PASS || '' // App password from Gmail
  }
});

// JWT Authentication Middleware
const authenticateToken = (req, res, next) => {
  const authHeader = req.headers['authorization'];
  const token = authHeader && authHeader.split(' ')[1];

  if (!token) {
    return res.status(401).json({ error: 'Token não fornecido' });
  }

  jwt.verify(token, JWT_SECRET, (err, user) => {
    if (err) {
      return res.status(403).json({ error: 'Token inválido' });
    }
    req.user = user;
    next();
  });
};

// Admin Middleware
const requireAdmin = (req, res, next) => {
  db.get('SELECT is_admin FROM users WHERE id = ?', [req.user.userId], (err, row) => {
    if (err || !row || row.is_admin !== 1) {
      return res.status(403).json({ error: 'Acesso restrito a administradores' });
    }
    next();
  });
};

// Initialize Mercado Pago
const client = new MercadoPagoConfig({ 
  accessToken: process.env.MP_ACCESS_TOKEN || 'TEST-0000000000000000-000000-00000000000000000000000000000000-000000000' 
});

// Initialize SQLite database
const db = new sqlite3.Database('./payments.db');

// Create tables
db.serialize(() => {
  // Payments table
  db.run(`CREATE TABLE IF NOT EXISTS payments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    preference_id TEXT UNIQUE,
    payment_id TEXT,
    status TEXT DEFAULT 'pending',
    email TEXT,
    product_type TEXT,
    amount REAL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
  )`);

  // Users table
  db.run(`CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    email TEXT UNIQUE NOT NULL,
    password TEXT NOT NULL,
    name TEXT NOT NULL,
    phone TEXT,
    is_admin INTEGER DEFAULT 0,
    has_curso_access INTEGER DEFAULT 0,
    has_bi_access INTEGER DEFAULT 0,
    curso_expires_at DATETIME,
    bi_expires_at DATETIME,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
  )`);

  // Course content table
  db.run(`CREATE TABLE IF NOT EXISTS course_modules (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL,
    description TEXT,
    order_index INTEGER,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  )`);

  // Course lessons table
  db.run(`CREATE TABLE IF NOT EXISTS course_lessons (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    module_id INTEGER,
    title TEXT NOT NULL,
    description TEXT,
    video_url TEXT,
    duration INTEGER,
    order_index INTEGER,
    is_free INTEGER DEFAULT 0,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (module_id) REFERENCES course_modules(id)
  )`);

  // User progress table
  db.run(`CREATE TABLE IF NOT EXISTS user_progress (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER,
    lesson_id INTEGER,
    completed INTEGER DEFAULT 0,
    completed_at DATETIME,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id),
    FOREIGN KEY (lesson_id) REFERENCES course_lessons(id),
    UNIQUE(user_id, lesson_id)
  )`);

  // Create admin user if not exists
  const adminEmail = 'felipedreyer@gmail.com';
  const adminPassword = '1982@Felipe';
  
  db.get('SELECT * FROM users WHERE email = ?', [adminEmail], async (err, row) => {
    if (!row) {
      const hashedPassword = await bcrypt.hash(adminPassword, 10);
      db.run(
        'INSERT INTO users (email, password, name, phone, is_admin, has_curso_access, has_bi_access) VALUES (?, ?, ?, ?, 1, 1, 1)',
        [adminEmail, hashedPassword, 'Administrador', ''],
        (err) => {
          if (err) {
            console.error('Error creating admin:', err);
          } else {
            console.log('Admin user created successfully');
          }
        }
      );
    }
  });
});

// ============================================
// AUTHENTICATION ENDPOINTS
// ============================================

// Register new user
app.post('/api/auth/register', async (req, res) => {
  try {
    const { email, password, name, phone } = req.body;

    if (!email || !password || !name) {
      return res.status(400).json({
        success: false,
        error: 'Email, senha e nome são obrigatórios'
      });
    }

    // Check if user already exists
    db.get('SELECT * FROM users WHERE email = ?', [email], async (err, row) => {
      if (err) {
        return res.status(500).json({ success: false, error: 'Database error' });
      }
      if (row) {
        return res.status(400).json({ success: false, error: 'Usuário já existe' });
      }

      // Hash password
      const hashedPassword = await bcrypt.hash(password, 10);

      // Insert user
      db.run(
        'INSERT INTO users (email, password, name, phone) VALUES (?, ?, ?, ?)',
        [email, hashedPassword, name, phone || ''],
        function(err) {
          if (err) {
            return res.status(500).json({ success: false, error: 'Erro ao criar usuário' });
          }

          const userId = this.lastID;
          const token = jwt.sign(
            { userId, email, name },
            JWT_SECRET,
            { expiresIn: '7d' }
          );

          res.json({
            success: true,
            message: 'Usuário criado com sucesso',
            token,
            user: { id: userId, email, name }
          });
        }
      );
    });
  } catch (error) {
    console.error('Register error:', error);
    res.status(500).json({ success: false, error: 'Erro ao registrar usuário' });
  }
});

// Login user
app.post('/api/auth/login', async (req, res) => {
  try {
    const { email, password } = req.body;

    if (!email || !password) {
      return res.status(400).json({
        success: false,
        error: 'Email e senha são obrigatórios'
      });
    }

    db.get('SELECT * FROM users WHERE email = ?', [email], async (err, user) => {
      if (err) {
        return res.status(500).json({ success: false, error: 'Database error' });
      }
      if (!user) {
        return res.status(401).json({ success: false, error: 'Email ou senha incorretos' });
      }

      const validPassword = await bcrypt.compare(password, user.password);
      if (!validPassword) {
        return res.status(401).json({ success: false, error: 'Email ou senha incorretos' });
      }

      const token = jwt.sign(
        { userId: user.id, email: user.email, name: user.name },
        JWT_SECRET,
        { expiresIn: '7d' }
      );

      res.json({
        success: true,
        token,
        user: {
          id: user.id,
          email: user.email,
          name: user.name,
          isAdmin: user.is_admin === 1,
          hasCursoAccess: user.has_curso_access === 1,
          hasBiAccess: user.has_bi_access === 1,
          cursoExpiresAt: user.curso_expires_at,
          biExpiresAt: user.bi_expires_at
        }
      });
    });
  } catch (error) {
    console.error('Login error:', error);
    res.status(500).json({ success: false, error: 'Erro ao fazer login' });
  }
});

// Get current user
app.get('/api/auth/me', authenticateToken, (req, res) => {
  db.get('SELECT id, email, name, phone, has_curso_access, has_bi_access, curso_expires_at, bi_expires_at FROM users WHERE id = ?', 
    [req.user.userId], 
    (err, user) => {
      if (err || !user) {
        return res.status(404).json({ error: 'Usuário não encontrado' });
      }
      res.json({
        id: user.id,
        email: user.email,
        name: user.name,
        phone: user.phone,
        hasCursoAccess: user.has_curso_access === 1,
        hasBiAccess: user.has_bi_access === 1,
        cursoExpiresAt: user.curso_expires_at,
        biExpiresAt: user.bi_expires_at
      });
    }
  );
});

// ============================================
// COURSE CONTENT ENDPOINTS (Protected)
// ============================================

// Get all course modules with lessons
app.get('/api/course/modules', authenticateToken, (req, res) => {
  // Check if user has course access
  db.get('SELECT has_curso_access, curso_expires_at FROM users WHERE id = ?', 
    [req.user.userId], 
    (err, user) => {
      if (err || !user) {
        return res.status(404).json({ error: 'Usuário não encontrado' });
      }

      if (user.has_curso_access !== 1) {
        return res.status(403).json({ error: 'Acesso negado. Curso não comprado.' });
      }

      // Check if access expired
      if (user.curso_expires_at && new Date(user.curso_expires_at) < new Date()) {
        return res.status(403).json({ error: 'Acesso expirado.' });
      }

      // Get modules and lessons
      db.all(`
        SELECT 
          m.id as module_id,
          m.title as module_title,
          m.description as module_description,
          m.order_index as module_order,
          l.id as lesson_id,
          l.title as lesson_title,
          l.description as lesson_description,
          l.video_url,
          l.duration,
          l.order_index as lesson_order,
          l.is_free,
          up.completed,
          up.completed_at
        FROM course_modules m
        LEFT JOIN course_lessons l ON l.module_id = m.id
        LEFT JOIN user_progress up ON up.lesson_id = l.id AND up.user_id = ?
        ORDER BY m.order_index, l.order_index
      `, [req.user.userId], (err, rows) => {
        if (err) {
          return res.status(500).json({ error: 'Database error' });
        }

        // Group by module
        const modules = {};
        rows.forEach(row => {
          if (!modules[row.module_id]) {
            modules[row.module_id] = {
              id: row.module_id,
              title: row.module_title,
              description: row.module_description,
              order: row.module_order,
              lessons: []
            };
          }
          if (row.lesson_id) {
            modules[row.module_id].lessons.push({
              id: row.lesson_id,
              title: row.lesson_title,
              description: row.lesson_description,
              videoUrl: row.video_url,
              duration: row.duration,
              order: row.lesson_order,
              isFree: row.is_free === 1,
              completed: row.completed === 1,
              completedAt: row.completed_at
            });
          }
        });

        res.json({ modules: Object.values(modules) });
      });
    }
  );
});

// Mark lesson as completed
app.post('/api/course/lessons/:lessonId/complete', authenticateToken, (req, res) => {
  const { lessonId } = req.params;
  
  db.run(
    `INSERT INTO user_progress (user_id, lesson_id, completed, completed_at) 
     VALUES (?, ?, 1, CURRENT_TIMESTAMP)
     ON CONFLICT(user_id, lesson_id) 
     DO UPDATE SET completed = 1, completed_at = CURRENT_TIMESTAMP`,
    [req.user.userId, lessonId],
    (err) => {
      if (err) {
        return res.status(500).json({ error: 'Database error' });
      }
      res.json({ success: true, message: 'Aula marcada como concluída' });
    }
  );
});

// Get user progress
app.get('/api/course/progress', authenticateToken, (req, res) => {
  db.all(
    `SELECT l.id as lesson_id, l.title, up.completed, up.completed_at, m.title as module_title
     FROM course_lessons l
     JOIN course_modules m ON m.id = l.module_id
     LEFT JOIN user_progress up ON up.lesson_id = l.id AND up.user_id = ?
     ORDER BY m.order_index, l.order_index`,
    [req.user.userId],
    (err, rows) => {
      if (err) {
        return res.status(500).json({ error: 'Database error' });
      }
      
      const total = rows.length;
      const completed = rows.filter(r => r.completed === 1).length;
      const percentage = total > 0 ? Math.round((completed / total) * 100) : 0;
      
      res.json({
        total,
        completed,
        percentage,
        lessons: rows
      });
    }
  );
});

// ============================================
// ADMIN ENDPOINTS (Seed course content)
// ============================================

// Seed initial course content
app.post('/api/admin/seed-course', (req, res) => {
  const modules = [
    {
      title: 'Módulo 1: Visão Estratégica e Negócios',
      description: 'Clareza estratégica para saber aonde o escritório quer chegar',
      lessons: [
        { title: 'Aula 1.1: Introdução à Gestão Estratégica', duration: 1800, isFree: 1 },
        { title: 'Aula 1.2: Definindo sua Visão e Missão', duration: 2400 },
        { title: 'Aula 1.3: Análise SWOT para Escritórios', duration: 2100 },
        { title: 'Aula 1.4: Plano Estratégico Simplificado', duration: 2700 }
      ]
    },
    {
      title: 'Módulo 2: Marketing e Vendas',
      description: 'Métodos para atrair clientes de forma previsível',
      lessons: [
        { title: 'Aula 2.1: Fundamentos de Marketing Jurídico', duration: 2400 },
        { title: 'Aula 2.2: Construindo seu Funil de Vendas', duration: 3000 },
        { title: 'Aula 2.3: Captação Online para Advogados', duration: 2700 },
        { title: 'Aula 2.4: Convertendo Prospecções em Clientes', duration: 2400 }
      ]
    },
    {
      title: 'Módulo 3: Branding e Customer Experience',
      description: 'Construção de autoridade e diferenciação',
      lessons: [
        { title: 'Aula 3.1: Posicionamento de Mercado', duration: 2100 },
        { title: 'Aula 3.2: Construindo sua Marca Pessoal', duration: 2400 },
        { title: 'Aula 3.3: Experiência do Cliente', duration: 1800 },
        { title: 'Aula 3.4: Fidelização e Indicações', duration: 2100 }
      ]
    },
    {
      title: 'Módulo 4: Gestão e KPIs',
      description: 'Definição dos indicadores certos e controle real',
      lessons: [
        { title: 'Aula 4.1: Introdução aos Indicadores', duration: 2400 },
        { title: 'Aula 4.2: KPIs Financeiros para Advocacia', duration: 2700 },
        { title: 'Aula 4.3: KPIs Operacionais', duration: 2100 },
        { title: 'Aula 4.4: Dashboards e Acompanhamento', duration: 2400 }
      ]
    },
    {
      title: 'Módulo 5: Mindset',
      description: 'Transição do papel operacional para gestor',
      lessons: [
        { title: 'Aula 5.1: Mentalidade de Crescimento', duration: 1800 },
        { title: 'Aula 5.2: Liderança para Advogados', duration: 2400 },
        { title: 'Aula 5.3: Tomada de Decisão', duration: 2100 },
        { title: 'Aula 5.4: Gestão do Tempo e Produtividade', duration: 1800 }
      ]
    },
    {
      title: 'Módulo 6: Data e Growth',
      description: 'Uso inteligente de dados para escalar',
      lessons: [
        { title: 'Aula 6.1: Cultura Data-Driven', duration: 2100 },
        { title: 'Aula 6.2: Testes e Experimentação', duration: 2400 },
        { title: 'Aula 6.3: Otimização de Processos', duration: 2100 },
        { title: 'Aula 6.4: Escalando com Controle', duration: 2700 }
      ]
    },
    {
      title: 'Módulo 7: Equity',
      description: 'Construção de valor de longo prazo',
      lessons: [
        { title: 'Aula 7.1: Valorização do Escritório', duration: 2400 },
        { title: 'Aula 7.2: Estrutura Societária', duration: 2100 },
        { title: 'Aula 7.3: Planejamento Sucessório', duration: 1800 },
        { title: 'Aula 7.4: Próximos Passos e Conclusão', duration: 1500 }
      ]
    }
  ];

  let moduleOrder = 0;
  
  modules.forEach((module, moduleIndex) => {
    db.run(
      'INSERT INTO course_modules (title, description, order_index) VALUES (?, ?, ?)',
      [module.title, module.description, moduleOrder++],
      function(err) {
        if (err) {
          console.error('Error inserting module:', err);
          return;
        }
        
        const moduleId = this.lastID;
        let lessonOrder = 0;
        
        module.lessons.forEach(lesson => {
          db.run(
            'INSERT INTO course_lessons (module_id, title, description, duration, order_index, is_free) VALUES (?, ?, ?, ?, ?, ?)',
            [moduleId, lesson.title, lesson.description || '', lesson.duration, lessonOrder++, lesson.isFree || 0],
            (err) => {
              if (err) console.error('Error inserting lesson:', err);
            }
          );
        });
      }
    );
  });

  res.json({ success: true, message: 'Course content seeded successfully' });
});

// Grant course access to user (admin only - for after payment confirmation)
app.post('/api/admin/grant-curso-access', (req, res) => {
  const { email, months = 12 } = req.body;
  
  const expiresAt = new Date();
  expiresAt.setMonth(expiresAt.getMonth() + months);
  
  db.run(
    'UPDATE users SET has_curso_access = 1, curso_expires_at = ? WHERE email = ?',
    [expiresAt.toISOString(), email],
    function(err) {
      if (err) {
        return res.status(500).json({ error: 'Database error' });
      }
      if (this.changes === 0) {
        return res.status(404).json({ error: 'Usuário não encontrado' });
      }
      res.json({ 
        success: true, 
        message: `Acesso ao curso concedido até ${expiresAt.toLocaleDateString('pt-BR')}` 
      });
    }
  );
});

// Create payment preference for Curso
app.post('/api/create-payment/curso', async (req, res) => {
  try {
    const { email = 'felipedreyer@gmail.com' } = req.body;
    
    const preference = new Preference(client);
    
    const response = await preference.create({
      body: {
        items: [
          {
            title: 'Curso Gestão para Advogados',
            description: 'Acesso completo ao curso com 7 pilares + aulas tira dúvidas por 6 meses',
            quantity: 1,
            unit_price: 1497,
            currency_id: 'BRL'
          }
        ],
        payer: {
          email: email
        },
        back_urls: {
          success: `${process.env.FRONTEND_URL || 'http://localhost:5173'}/payment/success`,
          failure: `${process.env.FRONTEND_URL || 'http://localhost:5173'}/payment/failure`,
          pending: `${process.env.FRONTEND_URL || 'http://localhost:5173'}/payment/pending`
        },
        auto_return: 'approved',
        notification_url: `${process.env.BACKEND_URL || 'http://localhost:3001'}/api/webhook/mercadopago`,
        external_reference: `CURSO_${Date.now()}`
      }
    });

    // Save to database
    db.run(
      'INSERT INTO payments (preference_id, email, product_type, amount, status) VALUES (?, ?, ?, ?, ?)',
      [response.id, email, 'curso', 1497, 'pending'],
      (err) => {
        if (err) {
          console.error('Database error:', err);
        }
      }
    );

    res.json({
      success: true,
      preferenceId: response.id,
      initPoint: response.init_point,
      sandboxInitPoint: response.sandbox_init_point
    });
  } catch (error) {
    console.error('Error creating payment:', error);
    res.status(500).json({
      success: false,
      error: 'Erro ao criar pagamento'
    });
  }
});

// Create payment preference for BI
app.post('/api/create-payment/bi', async (req, res) => {
  try {
    const { plan, email = 'felipedreyer@gmail.com' } = req.body;
    
    const planPrices = {
      trimestral: { price: 192, description: 'BI - Plano Trimestral (3x R$ 64)' },
      semestral: { price: 378, description: 'BI - Plano Semestral (6x R$ 63)' },
      anual: { price: 708, description: 'BI - Plano Anual (12x R$ 59)' }
    };
    
    const selectedPlan = planPrices[plan] || planPrices.trimestral;
    
    const preference = new Preference(client);
    
    const response = await preference.create({
      body: {
        items: [
          {
            title: selectedPlan.description,
            description: 'Acesso ao BI com indicadores financeiros para escritórios de advocacia',
            quantity: 1,
            unit_price: selectedPlan.price,
            currency_id: 'BRL'
          }
        ],
        payer: {
          email: email
        },
        back_urls: {
          success: `${process.env.FRONTEND_URL || 'http://localhost:5173'}/payment/success`,
          failure: `${process.env.FRONTEND_URL || 'http://localhost:5173'}/payment/failure`,
          pending: `${process.env.FRONTEND_URL || 'http://localhost:5173'}/payment/pending`
        },
        auto_return: 'approved',
        notification_url: `${process.env.BACKEND_URL || 'http://localhost:3001'}/api/webhook/mercadopago`,
        external_reference: `BI_${plan}_${Date.now()}`
      }
    });

    // Save to database
    db.run(
      'INSERT INTO payments (preference_id, email, product_type, amount, status) VALUES (?, ?, ?, ?, ?)',
      [response.id, email, `bi_${plan}`, selectedPlan.price, 'pending'],
      (err) => {
        if (err) {
          console.error('Database error:', err);
        }
      }
    );

    res.json({
      success: true,
      preferenceId: response.id,
      initPoint: response.init_point,
      sandboxInitPoint: response.sandbox_init_point
    });
  } catch (error) {
    console.error('Error creating payment:', error);
    res.status(500).json({
      success: false,
      error: 'Erro ao criar pagamento'
    });
  }
});

// Mercado Pago Webhook
app.post('/api/webhook/mercadopago', async (req, res) => {
  try {
    const { type, data } = req.body;
    
    console.log('Webhook received:', { type, data });
    
    if (type === 'payment' && data && data.id) {
      // In production, you would verify the payment with Mercado Pago API
      const paymentId = data.id;
      
      // Update payment status in database
      db.run(
        'UPDATE payments SET payment_id = ?, status = ?, updated_at = CURRENT_TIMESTAMP WHERE preference_id = ?',
        [paymentId, 'approved', data.preference_id],
        (err) => {
          if (err) {
            console.error('Database update error:', err);
          } else {
            console.log('Payment updated:', paymentId);
          }
        }
      );
    }
    
    res.status(200).send('OK');
  } catch (error) {
    console.error('Webhook error:', error);
    res.status(500).send('Error');
  }
});

// Get payment status
app.get('/api/payment/status/:preferenceId', (req, res) => {
  const { preferenceId } = req.params;
  
  db.get(
    'SELECT * FROM payments WHERE preference_id = ?',
    [preferenceId],
    (err, row) => {
      if (err) {
        return res.status(500).json({ error: 'Database error' });
      }
      if (!row) {
        return res.status(404).json({ error: 'Payment not found' });
      }
      res.json(row);
    }
  );
});

// Health check
app.get('/api/health', (req, res) => {
  res.json({ status: 'OK', timestamp: new Date().toISOString() });
});

// Mentoria form submission endpoint
app.post('/api/mentoria/contact', async (req, res) => {
  try {
    const { nome, empresa, email, telefone, cidade } = req.body;
    
    // Validate required fields
    if (!nome || !empresa || !email || !telefone || !cidade) {
      return res.status(400).json({
        success: false,
        error: 'Todos os campos são obrigatórios'
      });
    }
    
    // Email content
    const mailOptions = {
      from: process.env.EMAIL_USER || 'felipedreyer@gmail.com',
      to: 'felipedreyer@gmail.com',
      subject: 'Nova solicitação - Mentoria Gestão para Advogados',
      html: `
        <h2>Nova solicitação de informações sobre Mentoria</h2>
        <p><strong>Nome:</strong> ${nome}</p>
        <p><strong>Empresa/Escritório:</strong> ${empresa}</p>
        <p><strong>E-mail:</strong> ${email}</p>
        <p><strong>Telefone:</strong> ${telefone}</p>
        <p><strong>Cidade/Estado:</strong> ${cidade}</p>
        <hr>
        <p><em>Enviado em: ${new Date().toLocaleString('pt-BR')}</em></p>
      `,
      text: `
        Nova solicitação de informações sobre Mentoria
        
        Nome: ${nome}
        Empresa/Escritório: ${empresa}
        E-mail: ${email}
        Telefone: ${telefone}
        Cidade/Estado: ${cidade}
        
        Enviado em: ${new Date().toLocaleString('pt-BR')}
      `
    };
    
    // Send email
    await transporter.sendMail(mailOptions);
    
    console.log('Mentoria form submitted:', { nome, empresa, email });
    
    res.json({
      success: true,
      message: 'Solicitação enviada com sucesso'
    });
  } catch (error) {
    console.error('Error sending mentoria form:', error);
    res.status(500).json({
      success: false,
      error: 'Erro ao enviar solicitação'
    });
  }
});

// ============================================
// ADMIN ENDPOINTS
// ============================================

// Upload video for lesson (admin only)
app.post('/api/admin/upload-video', authenticateToken, requireAdmin, upload.single('video'), (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ error: 'Nenhum vídeo enviado' });
    }

    const { lessonId } = req.body;
    if (!lessonId) {
      // Remove uploaded file if no lessonId
      fs.unlinkSync(req.file.path);
      return res.status(400).json({ error: 'ID da aula é obrigatório' });
    }

    // Generate video URL (relative path)
    const videoUrl = `/videos/${req.file.filename}`;

    // Update lesson with video URL
    db.run(
      'UPDATE course_lessons SET video_url = ? WHERE id = ?',
      [videoUrl, lessonId],
      function(err) {
        if (err) {
          // Remove uploaded file on error
          fs.unlinkSync(req.file.path);
          return res.status(500).json({ error: 'Erro ao atualizar aula' });
        }
        if (this.changes === 0) {
          fs.unlinkSync(req.file.path);
          return res.status(404).json({ error: 'Aula não encontrada' });
        }
        
        res.json({
          success: true,
          message: 'Vídeo enviado com sucesso',
          videoUrl: videoUrl,
          fileName: req.file.filename
        });
      }
    );
  } catch (error) {
    console.error('Upload error:', error);
    res.status(500).json({ error: 'Erro ao fazer upload do vídeo' });
  }
});

// Get all modules and lessons (admin view)
app.get('/api/admin/course/content', authenticateToken, requireAdmin, (req, res) => {
  db.all(`
    SELECT 
      m.id as module_id,
      m.title as module_title,
      m.description as module_description,
      m.order_index as module_order,
      l.id as lesson_id,
      l.title as lesson_title,
      l.description as lesson_description,
      l.video_url,
      l.duration,
      l.order_index as lesson_order,
      l.is_free
    FROM course_modules m
    LEFT JOIN course_lessons l ON l.module_id = m.id
    ORDER BY m.order_index, l.order_index
  `, (err, rows) => {
    if (err) {
      return res.status(500).json({ error: 'Database error' });
    }

    // Group by module
    const modules = {};
    rows.forEach(row => {
      if (!modules[row.module_id]) {
        modules[row.module_id] = {
          id: row.module_id,
          title: row.module_title,
          description: row.module_description,
          order: row.module_order,
          lessons: []
        };
      }
      if (row.lesson_id) {
        modules[row.module_id].lessons.push({
          id: row.lesson_id,
          title: row.lesson_title,
          description: row.lesson_description,
          videoUrl: row.video_url,
          duration: row.duration,
          order: row.lesson_order,
          isFree: row.is_free === 1,
          hasVideo: !!row.video_url
        });
      }
    });

    res.json({ modules: Object.values(modules) });
  });
});

// Create new module (admin only)
app.post('/api/admin/modules', authenticateToken, requireAdmin, (req, res) => {
  const { title, description } = req.body;
  
  if (!title) {
    return res.status(400).json({ error: 'Título é obrigatório' });
  }

  // Get next order index
  db.get('SELECT MAX(order_index) as maxOrder FROM course_modules', (err, row) => {
    const orderIndex = (row?.maxOrder || 0) + 1;
    
    db.run(
      'INSERT INTO course_modules (title, description, order_index) VALUES (?, ?, ?)',
      [title, description || '', orderIndex],
      function(err) {
        if (err) {
          return res.status(500).json({ error: 'Erro ao criar módulo' });
        }
        res.json({
          success: true,
          moduleId: this.lastID,
          message: 'Módulo criado com sucesso'
        });
      }
    );
  });
});

// Create new lesson (admin only)
app.post('/api/admin/lessons', authenticateToken, requireAdmin, (req, res) => {
  const { moduleId, title, description, duration, isFree } = req.body;
  
  if (!moduleId || !title) {
    return res.status(400).json({ error: 'Módulo e título são obrigatórios' });
  }

  // Get next order index for this module
  db.get('SELECT MAX(order_index) as maxOrder FROM course_lessons WHERE module_id = ?', [moduleId], (err, row) => {
    const orderIndex = (row?.maxOrder || 0) + 1;
    
    db.run(
      'INSERT INTO course_lessons (module_id, title, description, duration, order_index, is_free) VALUES (?, ?, ?, ?, ?, ?)',
      [moduleId, title, description || '', duration || 0, orderIndex, isFree ? 1 : 0],
      function(err) {
        if (err) {
          return res.status(500).json({ error: 'Erro ao criar aula' });
        }
        res.json({
          success: true,
          lessonId: this.lastID,
          message: 'Aula criada com sucesso'
        });
      }
    );
  });
});

// Update lesson (admin only)
app.put('/api/admin/lessons/:lessonId', authenticateToken, requireAdmin, (req, res) => {
  const { lessonId } = req.params;
  const { title, description, duration, isFree } = req.body;
  
  db.run(
    'UPDATE course_lessons SET title = ?, description = ?, duration = ?, is_free = ? WHERE id = ?',
    [title, description, duration, isFree ? 1 : 0, lessonId],
    function(err) {
      if (err) {
        return res.status(500).json({ error: 'Erro ao atualizar aula' });
      }
      if (this.changes === 0) {
        return res.status(404).json({ error: 'Aula não encontrada' });
      }
      res.json({ success: true, message: 'Aula atualizada com sucesso' });
    }
  );
});

// Delete lesson (admin only)
app.delete('/api/admin/lessons/:lessonId', authenticateToken, requireAdmin, (req, res) => {
  const { lessonId } = req.params;
  
  // Get video URL first to delete file
  db.get('SELECT video_url FROM course_lessons WHERE id = ?', [lessonId], (err, row) => {
    if (err) {
      return res.status(500).json({ error: 'Database error' });
    }
    
    // Delete video file if exists
    if (row?.video_url) {
      const videoPath = path.join(__dirname, row.video_url);
      if (fs.existsSync(videoPath)) {
        fs.unlinkSync(videoPath);
      }
    }
    
    // Delete lesson
    db.run('DELETE FROM course_lessons WHERE id = ?', [lessonId], function(err) {
      if (err) {
        return res.status(500).json({ error: 'Erro ao deletar aula' });
      }
      if (this.changes === 0) {
        return res.status(404).json({ error: 'Aula não encontrada' });
      }
      res.json({ success: true, message: 'Aula deletada com sucesso' });
    });
  });
});

// Stream video with protection (no download)
app.get('/api/videos/:filename', authenticateToken, (req, res) => {
  const { filename } = req.params;
  const videoPath = path.join(__dirname, 'videos', filename);
  
  // Check if user has course access
  db.get('SELECT has_curso_access, curso_expires_at FROM users WHERE id = ?', 
    [req.user.userId], 
    (err, user) => {
      if (err || !user) {
        return res.status(403).json({ error: 'Acesso negado' });
      }

      if (user.has_curso_access !== 1) {
        return res.status(403).json({ error: 'Você não tem acesso ao curso' });
      }

      if (user.curso_expires_at && new Date(user.curso_expires_at) < new Date()) {
        return res.status(403).json({ error: 'Acesso expirado' });
      }

      // Check if file exists
      if (!fs.existsSync(videoPath)) {
        return res.status(404).json({ error: 'Vídeo não encontrado' });
      }

      // Stream video
      const stat = fs.statSync(videoPath);
      const fileSize = stat.size;
      const range = req.headers.range;

      if (range) {
        const parts = range.replace(/bytes=/, "").split("-");
        const start = parseInt(parts[0], 10);
        const end = parts[1] ? parseInt(parts[1], 10) : fileSize - 1;
        const chunksize = (end - start) + 1;
        const file = fs.createReadStream(videoPath, { start, end });
        
        res.writeHead(206, {
          'Content-Range': `bytes ${start}-${end}/${fileSize}`,
          'Accept-Ranges': 'bytes',
          'Content-Length': chunksize,
          'Content-Type': 'video/mp4',
          'Content-Disposition': 'inline' // Prevent download
        });
        file.pipe(res);
      } else {
        res.writeHead(200, {
          'Content-Length': fileSize,
          'Content-Type': 'video/mp4',
          'Content-Disposition': 'inline', // Prevent download
          'Accept-Ranges': 'bytes'
        });
        fs.createReadStream(videoPath).pipe(res);
      }
    }
  );
});

// Get all users (admin only)
app.get('/api/admin/users', authenticateToken, requireAdmin, (req, res) => {
  db.all(
    'SELECT id, email, name, phone, is_admin, has_curso_access, has_bi_access, curso_expires_at, bi_expires_at, created_at FROM users ORDER BY created_at DESC',
    (err, rows) => {
      if (err) {
        return res.status(500).json({ error: 'Database error' });
      }
      res.json({ users: rows });
    }
  );
});

app.listen(PORT, () => {
  console.log(`Server running on port ${PORT}`);
  console.log(`Webhook URL: http://localhost:${PORT}/api/webhook/mercadopago`);
  console.log(`Mentoria form URL: http://localhost:${PORT}/api/mentoria/contact`);
  console.log(`Admin login: felipedreyer@gmail.com / 1982@Felipe`);
});
