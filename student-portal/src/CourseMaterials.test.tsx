/** @vitest-environment jsdom */
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { CourseMaterials } from './CourseMaterials.tsx'
import type { CourseMaterial } from './types.ts'

afterEach(() => {
  cleanup()
})

const file: CourseMaterial = {
  id: 'm1',
  type: 'FILE',
  title: 'Инструкция',
  description: 'PDF для самостоятельной работы',
  fileName: 'manual.pdf',
  contentType: 'application/pdf',
  fileSize: 1536,
  downloadUrl: '/api/public/courses/c1/materials/m1/download',
  externalUrl: null,
}

const link: CourseMaterial = {
  id: 'm2',
  type: 'LINK',
  title: 'Справочник',
  description: null,
  fileName: null,
  contentType: null,
  fileSize: null,
  downloadUrl: null,
  externalUrl: 'https://docs.example.test/help',
}

describe('CourseMaterials', () => {
  it('не показывает блок без материалов', () => {
    const { container } = render(<CourseMaterials materials={[]} />)
    expect(container.textContent).toBe('')
    expect(screen.queryByRole('heading', { name: 'Материалы курса' })).toBeNull()
  })

  it('показывает файл и ссылку', () => {
    render(<CourseMaterials materials={[file, link]} />)
    expect(screen.getByRole('heading', { name: 'Материалы курса' })).toBeTruthy()
    expect(screen.getByText('Инструкция')).toBeTruthy()
    expect(screen.getByText('PDF')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Открыть' })).toBeTruthy()
    expect(screen.getByText('Справочник')).toBeTruthy()
    const anchor = screen.getByRole('link', { name: 'Открыть' })
    expect(anchor.getAttribute('href')).toBe('https://docs.example.test/help')
    expect(anchor.getAttribute('rel')).toBe('noopener noreferrer')
  })
})
