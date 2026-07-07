import { Route, Routes } from 'react-router-dom'
import { Home } from './pages/Home'
import { SessionGrid } from './pages/SessionGrid'
import { PhotoEditor } from './pages/PhotoEditor'
import { DeliverySettings } from './pages/DeliverySettings'

function App() {
  return (
    <Routes>
      <Route path="/" element={<Home />} />
      <Route path="/session/:name" element={<SessionGrid />} />
      <Route path="/session/:name/delivery" element={<DeliverySettings />} />
      <Route path="/session/:name/photo/:id" element={<PhotoEditor />} />
    </Routes>
  )
}

export default App
