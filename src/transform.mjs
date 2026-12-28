import { parse } from 'acorn'

// Only AST ranges are emitted. Keep defaults, computed keys and the RHS verbatim.
function target(node, source) {
  switch (node.type) {
    case 'Identifier': return `this[${JSON.stringify(node.name)}]`
    case 'RestElement': return '...' + target(node.argument, source)
    case 'AssignmentPattern':
      return target(node.left, source) + ' = ' + source(node.right)
    case 'ArrayPattern':
      return '[' + node.elements.map(e => e ? target(e, source) : '').join(',') +
        (node.elements.at(-1) === null ? ',' : '') + ']'
    case 'ObjectPattern':
      return '{' + node.properties.map(p => {
        if (p.type === 'RestElement') return target(p, source)
        const key = p.computed ? '[' + source(p.key) + ']' : source(p.key)
        return key + ': ' + target(p.value, source)
      }).join(',') + '}'
    default: throw new SyntaxError('Unsupported binding ' + node.type)
  }
}

function checkImports(node) {
  if (!node || typeof node !== 'object') return
  if (node.type === 'ImportExpression')
    throw new SyntaxError('Dynamic import() is disabled in the REPL; use built-in globals directly: file, edit, write, rg, fd, $, path')
  for (const child of Object.values(node)) checkImports(child)
}

export function transform(code) {
  let body
  try {
    ({ body } = parse(code, {
      ecmaVersion: 'latest',
      allowAwaitOutsideFunction: true,
      allowReturnOutsideFunction: true,
      preserveParens: true,
    }))
  } catch (error) {
    if (error instanceof SyntaxError && /'import' and 'export'/.test(error.message)) {
      throw new SyntaxError('import/export is disabled in the REPL; use built-in globals directly: file, edit, write, rg, fd, $, path')
    }
    throw error
  }
  checkImports(body)
  const source = node => code.slice(node.start, node.end)
  const statements = body.filter(node => node.type !== 'EmptyStatement')
  const hoisted = []
  const lines = []
  for (const node of statements) {
    if (node.type === 'VariableDeclaration') {
      for (const { id, init } of node.declarations) {
        const lhs = target(id, source)
        if (!init && node.kind === 'var') {
          lines.push(`if (!(${JSON.stringify(id.name)} in this)) ${lhs} = void 0;`)
        } else {
          lines.push(`(${lhs} = ${init ? source(init) : 'void 0'});`)
        }
      }
    } else if (node.type === 'FunctionDeclaration' || node.type === 'ClassDeclaration') {
      const dest = node.type === 'FunctionDeclaration' ? hoisted : lines
      dest.push(`${target(node.id, source)} = ${source(node)};`)
    } else if (node === statements.at(-1) && node.type === 'ExpressionStatement') {
      lines.push(`return (${source(node.expression)});`)
    } else {
      lines.push(source(node) + ';')
    }
  }
  return ['(async () => {', ...hoisted, ...lines, '})()'].join('\n')
}
