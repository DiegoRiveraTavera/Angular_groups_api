require('dotenv').config()
const express = require('express')
const { Pool } = require('pg')
const { logRequest, logError } = require('./logger')

const app = express()
app.use(express.json())
const pool = new Pool({ connectionString: process.env.DATABASE_URL })

// ✅ Middleware global de logging
app.use(async (req, res, next) => {
  const startTime = Date.now()

  // Extraer user_id del token si existe
  let userId = null
  const auth = req.headers.authorization
  if (auth?.startsWith('Bearer ')) {
    try {
      const decoded = jwt.verify(auth.split(' ')[1], process.env.JWT_SECRET)
      userId = decoded.id
    } catch {}
  }

  res.on('finish', async () => {
    const responseTimeMs = Date.now() - startTime
    const statusCode = res.statusCode

    if (statusCode >= 400) {
      await logError({
        method: req.method,
        endpoint: req.path,
        userId,
        ip: req.ip,
        statusCode,
        errorMessage: `HTTP ${statusCode}`
      })
    } else {
      await logRequest({
        method: req.method,
        endpoint: req.path,
        userId,
        ip: req.ip,
        statusCode,
        responseTimeMs
      })
    }
  })

  next()
})

// GET /user/:userId → grupos donde está el usuario
app.get('/user/:userId', async (req, res) => {
  try {
    const result = await pool.query(`
      SELECT g.*,
        (SELECT COUNT(*) FROM user_groups ug WHERE ug.group_id = g.id) as members_count,
        (SELECT COUNT(*) FROM tickets t WHERE t.group_id = g.id) as tickets_count
      FROM groups g
      INNER JOIN user_groups ug ON g.id = ug.group_id
      WHERE ug.user_id = $1
    `, [req.params.userId])
    res.json(result.rows)
  } catch (err) {
    console.error(err)
    res.status(500).json({ message: 'Error al obtener grupos del usuario' })
  }
})

// GET /:id/members
app.get('/:id/members', async (req, res) => {
  try {
    const result = await pool.query(`
      SELECT u.id, u.name, u.email
      FROM users u
      INNER JOIN user_groups ug ON u.id = ug.user_id
      WHERE ug.group_id = $1
    `, [req.params.id])
    res.json(result.rows)
  } catch (err) {
    console.error(err)
    res.status(500).json({ message: 'Error al obtener integrantes' })
  }
})

// POST /:id/members
app.post('/:id/members', async (req, res) => {
  try {
    const { user_id } = req.body
    if (!user_id) return res.status(400).json({ message: 'user_id requerido' })

    await pool.query(
      `INSERT INTO user_groups (user_id, group_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`,
      [user_id, req.params.id]
    )
    await pool.query(
      `UPDATE groups SET members_count = (
        SELECT COUNT(*) FROM user_groups WHERE group_id = $1
      ) WHERE id = $1`,
      [req.params.id]
    )
    res.status(201).json({ message: 'Integrante agregado' })
  } catch (err) {
    console.error(err)
    res.status(500).json({ message: 'Error al agregar integrante' })
  }
})

// DELETE /:id/members/:userId
app.delete('/:id/members/:userId', async (req, res) => {
  try {
    await pool.query(
      `DELETE FROM user_groups WHERE group_id = $1 AND user_id = $2`,
      [req.params.id, req.params.userId]
    )
    await pool.query(
      `UPDATE groups SET members_count = (
        SELECT COUNT(*) FROM user_groups WHERE group_id = $1
      ) WHERE id = $1`,
      [req.params.id]
    )
    res.json({ message: 'Integrante eliminado' })
  } catch (err) {
    console.error(err)
    res.status(500).json({ message: 'Error al eliminar integrante' })
  }
})

// GET / → localhost:4000/groups
app.get('/', async (req, res) => {
  const result = await pool.query(`
    SELECT g.*,
      (SELECT COUNT(*) FROM user_groups ug WHERE ug.group_id = g.id) as members_count,
      (SELECT COUNT(*) FROM tickets t WHERE t.group_id = g.id) as tickets_count
    FROM groups g
  `)
  res.json(result.rows)
})

// GET /:id → localhost:4000/groups/:id
app.get('/:id', async (req, res) => {
  const result = await pool.query('SELECT * FROM groups WHERE id = $1', [req.params.id])
  if (!result.rows[0]) return res.status(404).json({ message: 'Grupo no encontrado' })
  res.json(result.rows[0])
})

// POST / → localhost:4000/groups
app.post('/', async (req, res) => {
  const { name, level, author, description } = req.body
  const result = await pool.query(
    `INSERT INTO groups (name, level, author, description, members_count, tickets_count)
     VALUES ($1, $2, $3, $4, 0, 0) RETURNING *`,
    [name, level, author, description]
  )
  res.status(201).json(result.rows[0])
})

// PUT /:id → localhost:4000/groups/:id
app.put('/:id', async (req, res) => {
  const { name, level, author, description } = req.body
  const result = await pool.query(
    `UPDATE groups SET name=$1, level=$2, author=$3, description=$4
     WHERE id=$5 RETURNING *`,
    [name, level, author, description, req.params.id]
  )
  if (!result.rows[0]) return res.status(404).json({ message: 'Grupo no encontrado' })
  res.json(result.rows[0])
})

// DELETE /:id → localhost:4000/groups/:id
app.delete('/:id', async (req, res) => {
  const result = await pool.query('DELETE FROM groups WHERE id=$1 RETURNING id', [req.params.id])
  if (!result.rows[0]) return res.status(404).json({ message: 'Grupo no encontrado' })
  res.json({ message: 'Grupo eliminado' })
})

// GET /:id/members → integrantes del grupo
app.get('/:id/members', async (req, res) => {
  const result = await pool.query(`
    SELECT u.id, u.name, u.email
    FROM users u
    INNER JOIN user_groups ug ON u.id = ug.user_id
    WHERE ug.group_id = $1
  `, [req.params.id])
  res.json(result.rows)
})

// POST /:id/members → agregar integrante
app.post('/:id/members', async (req, res) => {
  const { user_id } = req.body
  await pool.query(
    `INSERT INTO user_groups (user_id, group_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`,
    [user_id, req.params.id]
  )
  // Actualizar contador
  await pool.query(
    `UPDATE groups SET members_count = (
      SELECT COUNT(*) FROM user_groups WHERE group_id = $1
    ) WHERE id = $1`,
    [req.params.id]
  )
  res.status(201).json({ message: 'Integrante agregado' })
})

// DELETE /:id/members/:userId → quitar integrante
app.delete('/:id/members/:userId', async (req, res) => {
  await pool.query(
    `DELETE FROM user_groups WHERE group_id = $1 AND user_id = $2`,
    [req.params.id, req.params.userId]
  )
  await pool.query(
    `UPDATE groups SET members_count = (
      SELECT COUNT(*) FROM user_groups WHERE group_id = $1
    ) WHERE id = $1`,
    [req.params.id]
  )
  res.json({ message: 'Integrante eliminado' })
})



app.listen(process.env.PORT, () => console.log(`Groups API en puerto ${process.env.PORT}`))