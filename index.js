require('dotenv').config()
const express = require('express')
const { Pool } = require('pg')

const app = express()
const pool = new Pool({ connectionString: process.env.DATABASE_URL })

app.get('/groups', async (req, res) => {
  const result = await pool.query('SELECT * FROM groups')
  res.json(result.rows)
})

app.listen(process.env.PORT, () => {
  console.log(`Groups API en puerto ${process.env.PORT}`)
})