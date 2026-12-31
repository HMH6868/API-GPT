"use client";

import React, { useState } from "react";
import { Check, Copy, Terminal } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

interface QuickstartTabsProps {
  baseUrl?: string;
  apiKeyPlaceholder?: string;
}

export function QuickstartTabs({
  baseUrl = "https://api.infinityapi.pro/v1",
  apiKeyPlaceholder = "sk-your-api-key",
}: QuickstartTabsProps) {
  const [copiedTab, setCopiedTab] = useState<string | null>(null);

  const curlCode = `curl ${baseUrl}/chat/completions \\
  -H "Content-Type: application/json" \\
  -H "Authorization: Bearer ${apiKeyPlaceholder}" \\
  -d '{
    "model": "gpt-4o-mini",
    "messages": [
      { "role": "user", "content": "Xin chào" }
    ]
  }'`;

  const pythonCode = `from openai import OpenAI

client = OpenAI(
    base_url="${baseUrl}",
    api_key="${apiKeyPlaceholder}",
)

response = client.chat.completions.create(
    model="gpt-4o-mini",
    messages=[{"role": "user", "content": "Xin chào"}],
)
print(response.choices[0].message.content)`;

  const nodeCode = `import OpenAI from "openai";

const client = new OpenAI({
  baseURL: "${baseUrl}",
  apiKey: "${apiKeyPlaceholder}",
});

const completion = await client.chat.completions.create({
  model: "gpt-4o-mini",
  messages: [{ role: "user", content: "Xin chào" }],
});
console.log(completion.choices[0].message.content);`;

  async function handleCopy(key: string, text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedTab(key);
      toast.success("Đã sao chép đoạn mã");
      window.setTimeout(() => {
        setCopiedTab((prev) => (prev === key ? null : prev));
      }, 1800);
    } catch {
      toast.error("Trình duyệt không cho phép sao chép tự động.");
    }
  }

  return (
    <div className="rounded-xl border border-border bg-card overflow-hidden">
      <Tabs defaultValue="curl" className="gap-0">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-secondary/40 px-4 py-2.5">
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            <Terminal className="size-4" strokeWidth={1.5} />
            <span className="font-mono">{baseUrl}</span>
          </div>
          <TabsList className="h-8">
            <TabsTrigger value="curl" className="px-2.5 text-xs">
              cURL
            </TabsTrigger>
            <TabsTrigger value="python" className="px-2.5 text-xs">
              Python
            </TabsTrigger>
            <TabsTrigger value="node" className="px-2.5 text-xs">
              Node.js
            </TabsTrigger>
          </TabsList>
        </div>

        {(
          [
            { id: "curl", code: curlCode },
            { id: "python", code: pythonCode },
            { id: "node", code: nodeCode },
          ] as const
        ).map((item) => (
          <TabsContent key={item.id} value={item.id} className="relative m-0">
            <div className="absolute top-3 right-3 z-10">
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-8 gap-1.5 bg-card text-xs"
                onClick={() => void handleCopy(item.id, item.code)}
              >
                {copiedTab === item.id ? (
                  <>
                    <Check className="size-3.5 text-positive" strokeWidth={1.5} />
                    <span>Đã chép</span>
                  </>
                ) : (
                  <>
                    <Copy className="size-3.5 text-muted-foreground" strokeWidth={1.5} />
                    <span>Sao chép</span>
                  </>
                )}
              </Button>
            </div>
            <pre className="overflow-x-auto p-4 pr-28 font-mono text-xs leading-6 text-foreground">
              <code>{item.code}</code>
            </pre>
          </TabsContent>
        ))}
      </Tabs>
    </div>
  );
}
