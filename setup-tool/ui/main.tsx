import './theme.css'
import { createRoot } from 'react-dom/client'
import { App } from './app.tsx'
import { applyTheme } from './appearance.ts'
import { reportErrors } from './setup.ts'

reportErrors()
applyTheme()
const root = document.getElementById('root')
if (root) createRoot(root).render(<App />)
