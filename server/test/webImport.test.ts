import { describe, expect, it } from 'vitest'
import { durationMinutes, fetchPublic, isPublicAddress, recipeFromHtml } from '../src/webImport.ts'

const page = (data: unknown) => `<html><head>
<script type="application/ld+json">{"@context":"https://schema.org","@type":"WebSite","name":"Site"}</script>
<script type="application/ld+json">${JSON.stringify(data)}</script></head><body>…</body></html>`

describe('reading a recipe from a web page', () => {
  it('reads schema.org Recipe data, also inside a @graph', () => {
    const html = page({ '@graph': [{ '@type': 'Organization' }, {
      '@type': ['Recipe'], name: 'Pancakes &amp; jam', recipeYield: ['4', '4 servings'], totalTime: 'PT1H5M',
      recipeIngredient: ['200 g flour', '2 <b>eggs</b>', ' '],
      recipeInstructions: [
        { '@type': 'HowToSection', name: 'Batter', itemListElement: [{ '@type': 'HowToStep', text: 'Mix&nbsp;well.' }] },
        { '@type': 'HowToStep', text: 'Fry for 2 minutes.' },
      ],
      image: [{ '@type': 'ImageObject', url: '/img/pancakes.jpg' }],
    }] })
    expect(recipeFromHtml(html, 'https://example.com/r/1')).toEqual({
      title: 'Pancakes & jam', servings: 4, minutes: 65, sourceUrl: 'https://example.com/r/1',
      ingredients: ['200 g flour', '2 eggs'], steps: ['Batter:', 'Mix well.', 'Fry for 2 minutes.'],
      imageUrl: 'https://example.com/img/pancakes.jpg',
    })
  })
  it('adds the preparation and cooking times when there is no total, and splits text steps', () => {
    const html = page({ '@type': 'Recipe', name: 'Soup', recipeYield: 6, prepTime: 'PT10M', cookTime: 'PT20M',
      recipeIngredient: ['1 l water'], recipeInstructions: 'Boil.<br>Serve.', image: 'https://cdn.example.com/a.jpg' })
    expect(recipeFromHtml(html, 'https://example.com/')).toMatchObject({ servings: 6, minutes: 30, steps: ['Boil.', 'Serve.'] })
  })
  it('returns null for a page without a recipe or with broken data', () => {
    expect(recipeFromHtml('<script type="application/ld+json">{oops</script>', 'https://example.com/')).toBeNull()
    expect(recipeFromHtml('<p>Just text</p>', 'https://example.com/')).toBeNull()
  })
  it('reads ISO 8601 durations', () => {
    expect(durationMinutes('PT1H30M')).toBe(90)
    expect(durationMinutes('P0DT0H45M')).toBe(45)
    expect(durationMinutes('45 minutes')).toBeNull()
  })
})

describe('fetching only public pages', () => {
  it('tells public addresses from home-network ones', () => {
    for (const address of ['8.8.8.8', '2606:4700::1111']) expect(isPublicAddress(address)).toBe(true)
    for (const address of ['127.0.0.1', '10.1.2.3', '192.168.1.10', '172.20.0.1', '169.254.169.254', '100.100.1.1',
      '0.0.0.0', '::1', 'fd00::1', 'fe80::1', '::ffff:192.168.1.1', 'localhost']) {
      expect(isPublicAddress(address)).toBe(false)
    }
  })
  it('refuses links to the home network or other protocols without connecting', async () => {
    for (const link of ['http://127.0.0.1/', 'http://[::1]/', 'http://192.168.1.1/admin', 'https://example.com:8080/']) {
      await expect(fetchPublic(link, 1000)).rejects.toMatchObject({ code: 'linkFailed' })
    }
    for (const link of ['file:///etc/passwd', 'ftp://example.com/', 'not a link']) {
      await expect(fetchPublic(link, 1000)).rejects.toMatchObject({ code: 'urlInvalid' })
    }
  })
  it('refuses a name that leads to the home network', async () => {
    await expect(fetchPublic('http://localhost:80/', 1000)).rejects.toMatchObject({ code: 'linkFailed' })
  })
})
