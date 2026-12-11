import { ChangeDetectionStrategy, Component, computed, inject, input, signal } from '@angular/core';
import { SID3_API_BASE_URL } from '../../core/api/api.config';
import { IconComponent } from '../ui/icon.component';

export type SnippetLang = 'curl' | 'ts' | 'python' | 'csharp';
export type SnippetAction = 'list-buckets' | 'upload' | 'list-objects' | 'download' | 'sign-download' | 'delete';

@Component({
  selector: 'sid3-api-snippet',
  imports: [IconComponent],
  template: `
    <div class="snippet">
      <div class="snippet__bar">
        <div class="segmented" role="tablist" aria-label="Linguagem do exemplo">
          @for (tab of langs; track tab.id) {
            <button type="button" role="tab" [attr.aria-selected]="lang() === tab.id" (click)="lang.set(tab.id)">
              {{ tab.label }}
            </button>
          }
        </div>
        <button class="btn btn--sm" type="button" (click)="copy()">
          <sid3-icon [name]="copied() ? 'check' : 'copy'" size="sm" />
          {{ copied() ? 'Copiado' : 'Copiar' }}
        </button>
      </div>
      <pre class="code-block"><code>{{ code() }}</code></pre>
    </div>
  `,
  styles: [
    `
      .snippet { display: grid; gap: var(--space-2); min-width: 0; }
      .snippet__bar { align-items: center; display: flex; flex-wrap: wrap; gap: var(--space-2); justify-content: space-between; }
    `
  ],
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class ApiSnippetComponent {
  private readonly apiBaseUrl = inject(SID3_API_BASE_URL);

  readonly action = input.required<SnippetAction>();
  readonly bucketId = input<string | null>(null);
  readonly objectId = input<string | null>(null);
  readonly objectKey = input<string>('avatares/foto.png');

  protected readonly lang = signal<SnippetLang>('curl');
  protected readonly copied = signal(false);

  protected readonly langs: Array<{ id: SnippetLang; label: string }> = [
    { id: 'curl', label: 'cURL' },
    { id: 'ts', label: 'TypeScript' },
    { id: 'python', label: 'Python' },
    { id: 'csharp', label: 'C#' }
  ];

  protected readonly code = computed(() => {
    const base = this.apiBaseUrl;
    const bId = this.bucketId() || 'BUCKET_ID';
    const oId = this.objectId() || 'OBJECT_ID';
    const key = this.objectKey() || 'avatares/foto.png';
    const l = this.lang();

    switch (this.action()) {
      case 'list-buckets':
        if (l === 'curl') return `curl "${base}/buckets" \\\n  -H "X-SID3-API-Key: SUA_CHAVE_DE_API"`;
        if (l === 'ts') return `const res = await fetch('${base}/buckets', {\n  headers: { 'X-SID3-API-Key': process.env.SID3_API_KEY! }\n});\nconst buckets = await res.json();`;
        if (l === 'python') return `import os, requests\n\nr = requests.get(\n    '${base}/buckets',\n    headers={'X-SID3-API-Key': os.environ['SID3_API_KEY']}\n)\nbuckets = r.json()`;
        return `using var http = new HttpClient();\nhttp.DefaultRequestHeaders.Add("X-SID3-API-Key", apiKey);\nvar json = await http.GetStringAsync("${base}/buckets");`;

      case 'upload':
        if (l === 'curl') return `curl -X POST "${base}/buckets/${bId}/objects" \\\n  -H "X-SID3-API-Key: SUA_CHAVE_DE_API" \\\n  -F "key=${key}" \\\n  -F "file=@./arquivo.png"`;
        if (l === 'ts') return `const form = new FormData();\nform.append('key', '${key}');\nform.append('file', file);\n\nconst res = await fetch('${base}/buckets/${bId}/objects', {\n  method: 'POST',\n  headers: { 'X-SID3-API-Key': process.env.SID3_API_KEY! },\n  body: form\n});`;
        if (l === 'python') return `with open('arquivo.png', 'rb') as f:\n    r = requests.post(\n        '${base}/buckets/${bId}/objects',\n        headers={'X-SID3-API-Key': api_key},\n        files={'file': f},\n        data={'key': '${key}'}\n    )`;
        return `using var form = new MultipartFormDataContent();\nform.Add(new StringContent("${key}"), "key");\nform.Add(new StreamContent(File.OpenRead("arquivo.png")), "file", "arquivo.png");\nvar resp = await http.PostAsync("${base}/buckets/${bId}/objects", form);`;

      case 'list-objects':
        if (l === 'curl') return `curl "${base}/buckets/${bId}/objects?delimiter=/" \\\n  -H "X-SID3-API-Key: SUA_CHAVE_DE_API"`;
        if (l === 'ts') return `const res = await fetch('${base}/buckets/${bId}/objects?delimiter=/', {\n  headers: { 'X-SID3-API-Key': process.env.SID3_API_KEY! }\n});\nconst { items, folders } = await res.json();`;
        if (l === 'python') return `r = requests.get(\n    '${base}/buckets/${bId}/objects',\n    headers={'X-SID3-API-Key': api_key},\n    params={'delimiter': '/'}\n)`;
        return `var json = await http.GetStringAsync("${base}/buckets/${bId}/objects?delimiter=/");`;

      case 'download':
        if (l === 'curl') return `curl "${base}/buckets/${bId}/objects/${oId}/download" \\\n  -H "X-SID3-API-Key: SUA_CHAVE_DE_API" \\\n  -o "${key.split('/').pop() || 'arquivo'}"`;
        if (l === 'ts') return `const res = await fetch('${base}/buckets/${bId}/objects/${oId}/download', {\n  headers: { 'X-SID3-API-Key': process.env.SID3_API_KEY! }\n});\nconst blob = await res.blob();`;
        if (l === 'python') return `r = requests.get('${base}/buckets/${bId}/objects/${oId}/download', headers={'X-SID3-API-Key': api_key}, stream=True)`;
        return `var bytes = await http.GetByteArrayAsync("${base}/buckets/${bId}/objects/${oId}/download");`;

      case 'sign-download':
        if (l === 'curl') return `curl -X POST "${base}/buckets/${bId}/objects/${oId}/sign-download?expiresIn=900" \\\n  -H "X-SID3-API-Key: SUA_CHAVE_DE_API"`;
        if (l === 'ts') return `const res = await fetch('${base}/buckets/${bId}/objects/${oId}/sign-download?expiresIn=900', {\n  method: 'POST',\n  headers: { 'X-SID3-API-Key': process.env.SID3_API_KEY! }\n});\nconst { url, expiresAt } = await res.json();`;
        if (l === 'python') return `r = requests.post('${base}/buckets/${bId}/objects/${oId}/sign-download?expiresIn=900', headers={'X-SID3-API-Key': api_key})\nsigned_url = r.json()['url']`;
        return `var resp = await http.PostAsync("${base}/buckets/${bId}/objects/${oId}/sign-download?expiresIn=900", null);`;

      case 'delete':
        if (l === 'curl') return `curl -X DELETE "${base}/buckets/${bId}/objects/${oId}" \\\n  -H "X-SID3-API-Key: SUA_CHAVE_DE_API"`;
        if (l === 'ts') return `await fetch('${base}/buckets/${bId}/objects/${oId}', {\n  method: 'DELETE',\n  headers: { 'X-SID3-API-Key': process.env.SID3_API_KEY! }\n});`;
        if (l === 'python') return `requests.delete('${base}/buckets/${bId}/objects/${oId}', headers={'X-SID3-API-Key': api_key})`;
        return `await http.DeleteAsync("${base}/buckets/${bId}/objects/${oId}");`;
    }
  });

  protected copy(): void {
    void navigator.clipboard.writeText(this.code()).then(() => {
      this.copied.set(true);
      setTimeout(() => this.copied.set(false), 2000);
    });
  }
}
