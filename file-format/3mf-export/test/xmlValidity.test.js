import { XMLParser, XMLValidator } from 'fast-xml-parser'
import * as assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { to3dmodel } from '../index.js'

const DATE = new Date(Date.UTC(2024, 0, 2))
const header = { creationDate: DATE, modificationDate: DATE }
const vertices = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1])
const indices = new Uint32Array([0, 2, 1, 0, 1, 3, 0, 3, 2, 1, 2, 3])

/** every element as an array, attributes without prefix, entities decoded */
const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '',
  parseTagValue: false,
  isArray: (_name, _jpath, _isLeafNode, isAttribute) => !isAttribute,
})
/** @param {string} xml */
const parse = xml => parser.parse(xml)
/**
 * @param {string} xml
 * @param {RegExp} regex
 */
const count = (xml, regex) => (xml.match(regex) ?? []).length
/**
 * all objects, wherever they are
 * @param {string} xml
 * @returns {Array<{id: string, name?: string}>}
 */
const objects = xml => parse(xml).model[0].resources.flatMap((/** @type {{object: any[]}} */ r) => r.object)

describe('3D model XML validity', () => {
  it('writes all objects in a single <resources> element', () => {
    const xml = to3dmodel({
      meshes: [
        { id: 1, vertices, indices },
        { id: 2, vertices, indices },
      ],
      components: [
        { id: 3, name: 'a', children: [{ objectID: 1 }, { objectID: 2 }] },
        { id: 4, name: 'b', children: [{ objectID: 3 }] },
      ],
      items: [{ objectID: 4 }],
      header,
    })
    assert.equal(count(xml, /<resources[ >/]/g), 1)
    assert.equal(count(xml, /<\/resources>/g), 1)
    const model = parse(xml).model[0]
    assert.equal(model.resources.length, 1)
    assert.deepEqual(
      model.resources[0].object.map((/** @type {{id: string}} */ o) => o.id),
      ['1', '2', '3', '4'],
    )
    assert.ok(xml.indexOf('</resources>') < xml.indexOf('<build>'))
  })

  it('writes an empty <resources/> element for a model without objects', () => {
    // the 3MF schema requires the element even when there are no objects
    const xml = to3dmodel({ meshes: [], items: [], header })
    assert.match(xml, /\n {2}<resources\/>\n {2}<build\/>\n<\/model>\n$/)
  })

  it('writes attributes whose value is "true" with the value', () => {
    const xml = to3dmodel({
      meshes: [{ id: 1, vertices, indices, name: 'true' }],
      components: [{ id: 2, name: 'true', children: [{ objectID: 1 }] }],
      items: [{ objectID: 2 }],
      header,
    })
    assert.equal(XMLValidator.validate(xml), true)
    assert.equal(count(xml, / name="true"/g), 2)
    assert.deepEqual(
      objects(xml).map(o => o.name),
      ['true', 'true'],
    )
  })

  it('skips header fields that are null', () => {
    // the types only allow strings, but JavaScript callers can pass null
    const nullFields = /** @type {any} */ ({ title: null, author: null, rating: null })
    const xml = to3dmodel({ meshes: [], items: [], header: { ...header, ...nullFields, description: 'd' } })
    assert.equal(XMLValidator.validate(xml), true)
    assert.doesNotMatch(xml, /#text/)
    assert.deepEqual(
      parse(xml).model[0].metadata.map((/** @type {{name: string}} */ m) => m.name),
      ['slic3rpe:Version3mf', 'Description', 'CreationDate', 'ModificationDate'],
    )
  })

  it('writes well-formed XML that decodes to the original names and metadata', () => {
    const names = ['true', 'false', 'a & b', '<object>', '"double"', "'single'", 'café 😀', ']]>', '&amp;']
    const xml = to3dmodel({
      meshes: names.map((name, i) => ({ id: i + 1, vertices, indices, name })),
      components: names.map((name, i) => ({ id: 100 + i, name, children: [{ objectID: i + 1 }] })),
      items: [{ objectID: 100 }],
      header: { ...header, title: names.join(' '), description: '' },
    })
    assert.equal(XMLValidator.validate(xml), true)
    assert.deepEqual(
      objects(xml).map(o => o.name),
      [...names, ...names],
    )
    const title = parse(xml).model[0].metadata.find((/** @type {{name: string}} */ m) => m.name === 'Title')
    assert.equal(title['#text'], names.join(' '))
  })
})
