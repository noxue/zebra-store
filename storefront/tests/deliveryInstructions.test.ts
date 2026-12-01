import { describe, expect, it } from 'vitest'
import { deliveryInstructionsHtml, deliveryInstructionsText } from '@/utils/deliveryInstructions'

const render = (instructions: string) => {
  const element = document.createElement('div')
  element.innerHTML = deliveryInstructionsHtml(instructions)
  return element
}

describe('DLV-02 delivery instruction links', () => {
  it('links pasted URLs once and leaves surrounding punctuation intact', () => {
    const text = '请打开 https://guide.example.test/use?q=1&x=2，或访问 (http://shop.example.test/abc(1)).'
    const instructions = render('<p>' + text + ' <a href="https://other.example.test">查看文档</a></p>')
    const links = [...instructions.querySelectorAll('a')]
    expect(links.map((link) => link.href)).toEqual([
      'https://guide.example.test/use?q=1&x=2',
      'http://shop.example.test/abc(1)',
      'https://other.example.test/',
    ])
    expect(instructions.textContent).toBe(text + ' 查看文档')
    expect(links.every((link) => link.target === '_blank' && link.rel === 'noopener noreferrer')).toBe(true)
  })

  it('keeps text-only delivery instructions as text and strips unsafe markup', () => {
    const plain = render('<p>请保留卡密，联系客服开通。</p>')
    expect(plain.querySelector('a')).toBeNull()
    expect(plain.textContent).toBe('请保留卡密，联系客服开通。')
    const safe = render('<img src="/test.png" onerror="x"><a href="javascript:void(0)" target="_blank">文字</a><a href="mailto:help@example.test">联系</a>')
    expect(safe.querySelector('img[onerror], a[target]')).toBeNull()
    expect(safe.querySelector('a[href]')?.getAttribute('href')).toBe('mailto:help@example.test')
  })

  it('preserves the destination of a rich-text link in the TXT', () => {
    expect(deliveryInstructionsText('<p>打开 <a href="https://guide.example.test/?a=1&amp;b=2">使用网站</a></p><p>保存卡密</p>')).toBe(
      '打开 使用网站 (https://guide.example.test/?a=1&b=2)\n保存卡密',
    )
  })
})
