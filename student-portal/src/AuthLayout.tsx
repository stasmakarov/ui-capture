import type { ReactNode } from 'react'
import { BrandLockup, BrandMark } from './BrandMark.tsx'

type AuthLayoutProps = {
  children: ReactNode
  onOpenFree?: () => void
}

const POINTS = [
  { title: 'Пошаговые сценарии', text: 'Каждый урок ведёт по реальному интерфейсу шаг за шагом.' },
  { title: 'Автопроверка шагов', text: 'Система сразу отмечает верные действия и ошибки.' },
  { title: 'Курсы и группы', text: 'Назначенные программы и открытый каталог в одном портале.' },
]

export function AuthLayout({ children, onOpenFree }: AuthLayoutProps) {
  return (
    <div className="portal auth-screen">
      <aside className="auth-art" aria-hidden="true">
        <div className="auth-art-panel">
          <div className="auth-art-top">
            <div className="auth-art-brand">
              <BrandMark size={36} />
              <strong>Тренажёр FinXXI</strong>
            </div>
            <span className="auth-art-pill">Интерактивная практика</span>
          </div>
          <h2>Осваивайте реальные интерфейсы на практике и без риска</h2>
          <ul className="auth-art-points">
            {POINTS.map((item) => (
              <li key={item.title}>
                <strong>{item.title}</strong>
                <span>{item.text}</span>
              </li>
            ))}
          </ul>
        </div>
      </aside>
      <section className="auth-panel">
        <div className="auth-panel-top">
          <div className="auth-mobile-brand">
            <BrandLockup compact />
          </div>
          {onOpenFree && (
            <button type="button" className="auth-free-top" onClick={onOpenFree}>
              Открытые курсы ↗
            </button>
          )}
        </div>
        <div className="auth-form-wrap">{children}</div>
        <p className="auth-footer">© 2026 FinXXI</p>
      </section>
    </div>
  )
}
