import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.jsx'
import AvisoConexion from './components/AvisoConexion.jsx'

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <AvisoConexion />
    <App />
  </StrictMode>,
)
