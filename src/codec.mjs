// Compiled inside the context alongside createPath. Keep all dependencies local.
export function createCodec() {
  class TextEncoder {
    get encoding() { return 'utf-8' }

    encode(input = '') {
      const source = String(input)
      const bytes = new Uint8Array(source.length * 3)
      const { written } = this.encodeInto(source, bytes)
      return bytes.slice(0, written)
    }

    encodeInto(source, destination) {
      if (!(destination instanceof Uint8Array)) throw new TypeError('Expected Uint8Array')
      let read = 0
      let written = 0
      for (const char of String(source)) {
        let point = char.codePointAt(0)
        if (point >= 0xd800 && point <= 0xdfff) point = 0xfffd
        const width = point < 0x80 ? 1 : point < 0x800 ? 2 : point < 0x10000 ? 3 : 4
        if (written + width > destination.length) break
        read += char.length
        if (width === 1) {
          destination[written++] = point
          continue
        }
        const prefix = width === 2 ? 0xc0 : width === 3 ? 0xe0 : 0xf0
        destination[written++] = prefix | (point >> (6 * (width - 1)))
        for (let shift = 6 * (width - 2); shift >= 0; shift -= 6) {
          destination[written++] = 0x80 | ((point >> shift) & 0x3f)
        }
      }
      return { read, written }
    }
  }

  function byteView(input) {
    if (input === undefined || input instanceof ArrayBuffer) return new Uint8Array(input)
    if (!ArrayBuffer.isView(input)) throw new TypeError('Expected ArrayBuffer or view')
    return new Uint8Array(input.buffer, input.byteOffset, input.byteLength)
  }

  class TextDecoder {
    #fatal
    #ignoreBOM
    #started = false
    #remaining = 0
    #point = 0
    #low = 0x80
    #high = 0xbf

    constructor(label = 'utf-8', options = {}) {
      const encoding = String(label).trim().toLowerCase()
      if (encoding !== 'utf-8' && encoding !== 'utf8') throw new RangeError('Only UTF-8 is supported')
      this.#fatal = Boolean(options?.fatal)
      this.#ignoreBOM = Boolean(options?.ignoreBOM)
    }

    get encoding() { return 'utf-8' }
    get fatal() { return this.#fatal }
    get ignoreBOM() { return this.#ignoreBOM }

    #invalid() {
      this.#remaining = 0
      this.#low = 0x80
      this.#high = 0xbf
      if (this.#fatal) {
        this.#started = false
        throw new TypeError('Invalid UTF-8')
      }
      return 0xfffd
    }

    #begin(lead) {
      this.#remaining = lead < 0xe0 ? 1 : lead < 0xf0 ? 2 : 3
      this.#point = lead & (0x3f >> this.#remaining)
      // Restrict the first continuation to exclude overlong forms, surrogates and > U+10FFFF.
      if (lead === 0xe0) this.#low = 0xa0
      if (lead === 0xf0) this.#low = 0x90
      if (lead === 0xed) this.#high = 0x9f
      if (lead === 0xf4) this.#high = 0x8f
    }

    decode(input, options = {}) {
      const bytes = byteView(input)
      const stream = Boolean(options?.stream)
      let result = ''
      for (let i = 0; i < bytes.length; i++) {
        const byte = bytes[i]
        let point
        if (!this.#remaining) {
          if (byte >= 0xc2 && byte <= 0xf4) {
            this.#begin(byte)
            continue
          }
          point = byte < 0x80 ? byte : this.#invalid()
        } else if (byte < this.#low || byte > this.#high) {
          point = this.#invalid()
          i-- // Reprocess the offending byte as a lead.
        } else {
          this.#low = 0x80
          this.#high = 0xbf
          this.#point = (this.#point << 6) | (byte & 0x3f)
          if (--this.#remaining) continue
          point = this.#point
        }
        if (this.#started || this.#ignoreBOM || point !== 0xfeff) result += String.fromCodePoint(point)
        this.#started = true
      }
      if (!stream) {
        if (this.#remaining) result += String.fromCodePoint(this.#invalid())
        this.#started = false
      }
      return result
    }
  }

  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
  function btoa(input) {
    if (!arguments.length) throw new TypeError('Expected a binary string')
    const text = String(input)
    let result = ''
    let bits = 0
    let value = 0
    for (let i = 0; i < text.length; i++) {
      const byte = text.charCodeAt(i)
      if (byte > 255) throw new TypeError('Invalid binary string')
      value = (value << 8) | byte
      bits += 8
      while (bits >= 6) {
        bits -= 6
        result += alphabet[(value >> bits) & 63]
      }
    }
    if (bits) result += alphabet[(value << (6 - bits)) & 63]
    return result.padEnd(Math.ceil(result.length / 4) * 4, '=')
  }

  function atob(input) {
    if (!arguments.length) throw new TypeError('Expected Base64')
    return decodeBase64(input)
  }

  function decodeBase64(input, bytes) {
    let offset = 0
    let result = ''
    let bits = 0
    let value = 0
    let padding = 0
    for (const char of String(input)) {
      if (' \t\n\f\r'.includes(char)) continue
      if (char === '=') {
        padding++
        continue
      }
      const digit = alphabet.indexOf(char)
      if (padding || digit < 0) throw new TypeError('Invalid Base64')
      value = (value << 6) | digit
      bits += 6
      if (bits >= 8) {
        bits -= 8
        const byte = (value >> bits) & 255
        if (bytes) bytes[offset++] = byte
        else result += String.fromCharCode(byte)
      }
    }
    if (bits === 6 || (padding && padding * 2 !== bits)) throw new TypeError('Invalid Base64')
    return bytes ? bytes.subarray(0, offset) : result
  }

  function binary(text) {
    const padding = text.endsWith('==') ? 2 : text.endsWith('=') ? 1 : 0
    return decodeBase64(text, new Uint8Array(text.length / 4 * 3 - padding))
  }
  return { TextEncoder, TextDecoder, atob, btoa, binary }
}
