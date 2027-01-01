#!/usr/bin/env python3
"""Checks that a branch only changed comments: takes the comments out of every changed file, as it is now and as it was, and
compares what's left. Ends with an error if any code is different.

    python3 tools/claude/comments_only.py                 compared with origin/main
    python3 tools/claude/comments_only.py v1.7.3          compared with any tag, branch or commit

Files whose code is only split into lines differently are marked as such. New files, deleted files and files that
aren't code (README.md, pictures) are listed, but not compared.
"""
import ast, pathlib, re, subprocess, sys

ROOT = pathlib.Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'tools'))
sys.dont_write_bytecode = True
from uncommented import plain  # it knows where a script's comments are


def git(*args):
    """What a git command prints, run in the repo."""
    return subprocess.run(['git', '-C', str(ROOT), *args], capture_output=True, text=True, check=True).stdout


def tidy(code):
    """The lines that have something in them, without spaces at the end."""
    return '\n'.join(line.rstrip() for line in code.split('\n') if line.strip())


def script(code):
    """A script without its comments."""
    for start, end in reversed(plain(code)[1]):
        code = code[:start] + code[end:]
    return tidy(code)


def python(code):
    """What a Python file does, without its comments and docstrings, or the comments in scripts that it has in quotes."""
    tree = ast.parse(code)
    for node in ast.walk(tree):
        if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef, ast.Module)) and ast.get_docstring(node) is not None:
            node.body = node.body[1:] or [ast.Pass()]
        elif isinstance(node, ast.Constant) and isinstance(node.value, str) and re.search(r'=>|\bfunction\b', node.value):
            node.value = script(node.value)
    return ast.dump(tree)


def without(pattern):
    """What takes the comments out of files where they look like this. Texts in quotes stay, if the pattern has them too."""
    found = re.compile(pattern, re.S | re.M)
    return lambda code: tidy(found.sub(lambda m: m[0] if m[0][0] in '"\'' else '', code))


C_LIKE = without(r'"(?:\\.|[^"\\\n])*"|\'(?:\\.|[^\'\\\n])*\'|//[^\n]*|/\*.*?\*/')
MARKUP, HASHES = without(r'<!--.*?-->'), without(r'^[ \t]*#[^\n]*')
KINDS = {'.js': script, '.py': python, '.java': C_LIKE, '.gradle': C_LIKE, '.swift': C_LIKE, '.css': without(r'/\*.*?\*/'),
         '.html': MARKUP, '.xml': MARKUP, '.yml': HASHES, '.properties': HASHES}


def main():
    """Compares the files one by one."""
    base = sys.argv[1] if len(sys.argv) > 1 else 'origin/main'
    base = git('merge-base', base, 'HEAD').strip()  # (what has been added there since doesn't count)
    different = 0
    new = [('A', name) for name in git('ls-files', '--others', '--exclude-standard').splitlines()]
    for state, name in [line.split('\t') for line in git('diff', '--name-status', '--no-renames', base).splitlines()] + new:
        bare = KINDS.get(pathlib.Path(name).suffix)
        if state != 'M' or not bare:
            print({'A': 'new      ', 'D': 'deleted  '}.get(state, 'not code '), name)
            continue
        old, now = bare(git('show', f'{base}:{name}')), bare((ROOT / name).read_text(encoding='utf8'))
        split = old != now and old.split() == now.split()
        different += old != now and not split
        print('same     ' if old == now or split else 'DIFFERENT', name, '(but split into lines differently)' if split else '')
    print(f'{different} with different code' if different else 'only comments changed')
    sys.exit(different > 0)


if __name__ == '__main__':
    main()
