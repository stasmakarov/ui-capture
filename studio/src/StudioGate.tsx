import { useEffect, useState } from 'react'
import App from '../../player/src/App.tsx'
import { BrandLogo } from './BrandLogo.tsx'
import { StudioApp } from './StudioApp.tsx'
import './studio-gate.css'

export function StudioGate() {
  const play = new URLSearchParams(window.location.search).get('play')
  const [mode, setMode] = useState<'loading' | 'studio' | 'player'>(play ? 'player' : 'loading')

  useEffect(() => {
    if (play) return
    let cancelled = false
    fetch('/api/health')
      .then((response) => {
        if (!cancelled) setMode(response.ok ? 'studio' : 'player')
      })
      .catch(() => {
        if (!cancelled) setMode('player')
      })
    return () => {
      cancelled = true
    }
  }, [play])

  useEffect(() => {
    if (mode === 'player') return
    document.title = 'Тренажёр FinXXI · Студия'
  }, [mode])

  if (mode === 'loading') {
    return (
      <div className="studio-gate">
        <section className="studio-gate-brand">
          <BrandLogo size={56} />
          <div>
            <h1>Тренажёр FinXXI · Студия</h1>
            <p>Рабочее место преподавателя: запись, сборка и обезличивание уроков.</p>
          </div>
        </section>
        <div className="studio-gate-main">
          <section className="studio-gate-card">
            <h2>Подключение студии</h2>
            <p>Проверяем локальный сервис и готовим рабочее пространство.</p>
            <ul className="studio-status-list">
              <li className="wait"><i /><span>Локальный сервер студии</span></li>
              <li className="wait"><i /><span>Каталог уроков</span></li>
              <li className="wait"><i /><span>Связь с платформой</span></li>
            </ul>
          </section>
        </div>
      </div>
    )
  }
  if (mode === 'player') return <App />
  return <StudioApp />
}
