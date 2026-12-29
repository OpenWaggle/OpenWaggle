import { describe, expect, it } from 'vitest'
import {
  parseGithubMarkdownTemplate,
  parseGithubTemplateConfig,
  parseGithubYamlFormTemplate,
} from '../github-issue-templates'

describe('GitHub issue templates parsing', () => {
  it('parses YAML issue form templates with all field types', () => {
    const yaml = `name: Bug Report
description: File a bug report
title: "[Bug]: "
labels: ["bug", "triage"]
assignees:
  - mona
body:
  - type: markdown
    attributes:
      value: |
        Thanks for filing a bug.
  - type: input
    id: version
    attributes:
      label: Version
      placeholder: 1.0.0
    validations:
      required: true
  - type: textarea
    id: repro
    attributes:
      label: Steps
      render: bash
    validations:
      required: false
  - type: dropdown
    id: os
    attributes:
      label: OS
      default: 1
      options:
        - macOS
        - Linux
    validations:
      required: true
  - type: checkboxes
    id: terms
    attributes:
      label: Checks
      options:
        - label: Searched existing issues
          required: true`

    const parsed = parseGithubYamlFormTemplate('bug_report.yml', yaml)
    expect(parsed.kind).toBe('form')
    expect(parsed.name).toBe('Bug Report')
    expect(parsed.labels).toEqual(['bug', 'triage'])
    expect(parsed.assignees).toEqual(['mona'])
    expect(parsed.fields).toEqual([
      { kind: 'markdown', value: 'Thanks for filing a bug.' },
      { kind: 'input', id: 'version', label: 'Version', placeholder: '1.0.0', required: true },
      { kind: 'textarea', id: 'repro', label: 'Steps', render: 'bash', required: false },
      {
        kind: 'dropdown',
        id: 'os',
        label: 'OS',
        options: ['macOS', 'Linux'],
        defaultIndex: 1,
        multiple: false,
        required: true,
      },
      {
        kind: 'checkboxes',
        id: 'terms',
        label: 'Checks',
        options: [{ label: 'Searched existing issues', required: true }],
      },
    ])
  })

  it('parses Markdown templates with frontmatter and filters non-https config.yml contact links', () => {
    const md = `---\nname: Feature request\nabout: Suggest an idea\ntitle: "feat: "\nlabels: enhancement, ui\n---\n\nDescribe the feature.`
    const parsed = parseGithubMarkdownTemplate('feature.md', md)
    expect(parsed).toMatchObject({
      kind: 'markdown',
      name: 'Feature request',
      description: 'Suggest an idea',
      title: 'feat: ',
      labels: ['enhancement', 'ui'],
      body: 'Describe the feature.',
    })

    const cfg = parseGithubTemplateConfig(
      'blank_issues_enabled: false\ncontact_links:\n  - name: Discussions\n    url: https://github.com/acme/widgets/discussions\n    about: Ask questions here\n  - name: Script\n    url: javascript:alert(1)\n  - name: Local\n    url: file:///etc/passwd\n  - name: Http\n    url: http://example.com/forum',
    )
    expect(cfg).toEqual({
      blankIssuesEnabled: false,
      contactLinks: [
        {
          name: 'Discussions',
          url: 'https://github.com/acme/widgets/discussions',
          about: 'Ask questions here',
        },
      ],
    })
  })
})
