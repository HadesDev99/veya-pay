export const meta = {
  name: 'task',
  description:
    'Làm 1 task từ Notion board: chọn task → claim Đang làm → scope gate theo SPEC → build → soát 5 bất biến → verify → fix → gate → đẩy log về Notion',
  whenToUse:
    'Khi làm task build cho VeyaPay. Không args = tự lấy task Backlog gần deadline nhất trên board. Có args = chỉ định task, ví dụ args: "M3" hoặc args: "scaffold monorepo". Tự dừng nếu task đụng NEVER hoặc cần đổi schema/contract interface.',
  phases: [
    { title: 'Chọn task', detail: 'đọc Notion board, chọn + claim task sang Đang làm' },
    { title: 'Scope gate', detail: 'đối chiếu SPEC MUST/NEVER + phát hiện file dùng chung' },
    { title: 'Plan', detail: 'kế hoạch build ngắn, bám TECHNICAL_SPEC + tiêu chí Xong khi' },
    { title: 'Build', detail: 'builder đơn luồng — chỉ agent duy nhất được ghi file' },
    { title: 'Review', detail: '7 reviewer song song soát bất biến + luồng demo' },
    { title: 'Verify', detail: 'skeptic phản biện từng finding 🔴 để loại báo nhầm' },
    { title: 'Fix', detail: 'sửa các 🔴 đã confirm' },
    { title: 'Gate', detail: 'forge test / npm run build' },
    { title: 'Cập nhật Notion', detail: 'đẩy log + đổi trạng thái sang Chờ review' },
  ],
}

const REQUESTED = typeof args === 'string' ? args : (args && args.task) || null

const REPO = '/Users/tuan/Works/veyapay'

// Notion board — đã resolve sẵn, agent không phải đi search lại.
const BOARD_DB = 'https://app.notion.com/p/0abb2ec885af45cd81045bc0e81852e7'
const BOARD_DS = 'collection://d402496c-e304-45d1-83d5-b93a4ae5e351'

const NOTION_CTX = `
NOTION BOARD — "VeyaPay — ARC Hackathon Board"
- Database: ${BOARD_DB}
- Data source (dùng làm tên bảng trong SQL): ${BOARD_DS}

Để dùng Notion, ToolSearch trước:
  ToolSearch({query: "select:mcp__claude_ai_Notion__notion-query-data-sources,mcp__claude_ai_Notion__notion-update-page,mcp__claude_ai_Notion__notion-fetch,mcp__claude_ai_Notion__notion-create-comment", max_results: 5})

Schema cột (tên cột có dấu, phải quote trong SQL):
- "Task"        TEXT   — title
- "Trạng thái"  TEXT   — một trong ["Backlog", "Đang làm", "Chờ review", "Xong"]
- "Ưu tiên"     TEXT   — một trong ["MUST", "NICE", "Vận hành"]
- "Giai đoạn"   TEXT   — một trong ["G1 — Ý tưởng", "G2 — Dựng khung", "G3 — Build", "G4 — Polish", "G5 — Demo & Pitch"]
- "Ghi chú"     TEXT   — thường chứa TIÊU CHÍ "Xong khi:" của task
- "date:Deadline:start" TEXT — ISO date. Đọc/ghi qua tên mở rộng này, không phải "Deadline".
- url           TEXT   — URL trang task

Đổi trạng thái:
  notion-update-page({page_id: "<id>", command: "update_properties", properties: {"Trạng thái": "Đang làm"}})

QUY TẮC TRẠNG THÁI (không được vi phạm):
- AI KHÔNG BAO GIỜ set "Xong". Chỉ T set "Xong" sau khi test tay.
- AI chỉ được set: "Đang làm" (khi bắt đầu) và "Chờ review" (khi build + gate pass).
`.trim()

const CONTEXT = `
Dự án: VeyaPay (ARC Hackathon, deadline 9/8). Gửi USDC đến phone/email/username,
người nhận chưa có ví vẫn nhận được qua escrow onchain.

Repo: ${REPO}
BẮT BUỘC đọc trước: ${REPO}/SPEC.md (thắng mọi xung đột),
rồi ${REPO}/docs/TECHNICAL_SPEC.md cho chi tiết kỹ thuật.

Monorepo: contracts/ (Foundry), apps/api/ (Next.js API-only), apps/mobile/ (Expo React Native), docs/ (chỉ đọc).
Ưu tiên: TỐC ĐỘ và LUỒNG DEMO CHẠY ĐƯỢC > code đẹp > architecture chuẩn.
`.trim()

const INVARIANTS = `
BẤT BIẾN BẢO MẬT (không bao giờ vi phạm):
1. Phone/email KHÔNG BAO GIỜ xuất hiện onchain, trong calldata, events, hoặc client-visible logs
   — chỉ encrypted value + blind index trong DB.
2. Backend chuẩn bị transaction nhưng KHÔNG ký thay user.
3. Refund chỉ về đúng sender đã ghi trong claim.
4. Claim settle/refund đúng 1 lần; admin không rút được escrow.
5. Claim authorization không replay được (EIP-712, single-use theo claimId).
`.trim()

const PROHIBITIONS = `
CẤM:
- KHÔNG thêm thư viện mới khi chưa hỏi.
- KHÔNG đổi schema DB / contract interface khi chưa hỏi.
- KHÔNG làm gì trong mục NEVER của SPEC.md §5.
- KHÔNG refactor file không liên quan đến task.
- KHÔNG tự commit (T commit sau khi test tay).
- KHÔNG hardcode private key/API key — dùng env, cập nhật .env.example.
`.trim()

// ─────────────────────────────────────────────────────────────
const PICK_SCHEMA = {
  type: 'object',
  required: ['found', 'pageId', 'title'],
  properties: {
    found: { type: 'boolean', description: 'false nếu không có task nào khớp / board rỗng' },
    pageId: { type: 'string' },
    pageUrl: { type: 'string' },
    title: { type: 'string' },
    ghiChu: { type: 'string', description: 'Cột Ghi chú — thường là tiêu chí "Xong khi:"' },
    uuTien: { type: 'string' },
    giaiDoan: { type: 'string' },
    deadline: { type: 'string' },
    pageBody: { type: 'string', description: 'Nội dung body trang task, rỗng nếu trang trắng' },
    claimed: { type: 'boolean', description: 'true nếu đã set Trạng thái = "Đang làm" thành công' },
    reason: { type: 'string', description: 'Vì sao chọn task này, 1 câu' },
  },
}

const SCOPE_SCHEMA = {
  type: 'object',
  required: ['verdict', 'reason', 'specRefs'],
  properties: {
    verdict: {
      type: 'string',
      enum: ['proceed', 'ask', 'reject'],
      description:
        'proceed = trong MUST/NICE, không đụng gì cần hỏi; ask = cần T quyết (đổi schema/contract interface/thêm lib/file dùng chung); reject = đụng NEVER SPEC §5',
    },
    reason: { type: 'string', description: '1-2 câu, tiếng Việt' },
    milestone: { type: 'string', description: 'Mã MUST liên quan, ví dụ M3. Rỗng nếu không map được.' },
    specRefs: { type: 'array', items: { type: 'string' } },
    neverViolations: { type: 'array', items: { type: 'string' } },
    questionsForT: { type: 'array', items: { type: 'string' } },
    filesLikelyTouched: { type: 'array', items: { type: 'string' } },
  },
}

const PLAN_SCHEMA = {
  type: 'object',
  required: ['steps', 'files'],
  properties: {
    steps: { type: 'array', items: { type: 'string' } },
    files: { type: 'array', items: { type: 'string' } },
    risks: { type: 'array', items: { type: 'string' } },
    manualTest: { type: 'string', description: 'T test tay thế nào, 1-2 dòng' },
  },
}

const FINDINGS_SCHEMA = {
  type: 'object',
  required: ['findings'],
  properties: {
    findings: {
      type: 'array',
      items: {
        type: 'object',
        required: ['severity', 'file', 'issue', 'fix'],
        properties: {
          severity: { type: 'string', enum: ['red', 'yellow'] },
          file: { type: 'string' },
          line: { type: 'number' },
          issue: { type: 'string', description: '1 câu, tiếng Việt' },
          fix: { type: 'string', description: 'Cách sửa, 1 câu' },
        },
      },
    },
  },
}

const VERDICT_SCHEMA = {
  type: 'object',
  required: ['refuted', 'reason'],
  properties: {
    refuted: { type: 'boolean', description: 'true nếu báo nhầm. Không chắc → true.' },
    reason: { type: 'string' },
  },
}

const GATE_SCHEMA = {
  type: 'object',
  required: ['passed', 'commandsRun'],
  properties: {
    passed: { type: 'boolean' },
    commandsRun: { type: 'array', items: { type: 'string' } },
    failureOutput: { type: 'string', description: 'Output lỗi thật, cắt gọn. Rỗng nếu pass.' },
  },
}

// ─────────────────────────────────────────────────────────────
phase('Chọn task')

const pick = await agent(
  `${CONTEXT}

${NOTION_CTX}

Bạn là task picker. KHÔNG sửa file code nào.

${
  REQUESTED
    ? `T chỉ định task: "${REQUESTED}". Tìm row khớp nhất trên board (khớp mã Mx hoặc từ khóa trong tên Task).`
    : `T không chỉ định task. Chọn task tiếp theo theo thứ tự ưu tiên:
1. Lọc "Trạng thái" = 'Backlog'.
2. Trong đó ưu tiên "Ưu tiên" = 'MUST' trước, rồi 'Vận hành', cuối cùng 'NICE'.
3. Trong cùng mức ưu tiên, lấy "date:Deadline:start" sớm nhất (NULL = xếp cuối).
4. Tôn trọng thứ tự MUST trong SPEC §3 — không nhảy cóc sang M4 khi M1 chưa xong.

Nếu đã có task nào đang ở "Đang làm", CHỌN CHÍNH NÓ thay vì mở task mới (đang làm dở).`
}

Sau khi chọn:
1. Dùng notion-fetch lấy body trang task (có thể trắng — không sao).
2. Set "Trạng thái" = "Đang làm" cho đúng trang đó, rồi báo claimed=true.

Trả về đầy đủ pageId, title, ghiChu (tiêu chí "Xong khi"), uuTien, giaiDoan, deadline, pageBody.
Không tìm được task nào → found=false.`,
  { label: 'pick-task', schema: PICK_SCHEMA }
)

if (!pick || !pick.found) {
  log('⚠️ Không tìm được task nào trên board')
  return {
    stopped: 'no-task',
    requested: REQUESTED,
    message: REQUESTED
      ? `Không thấy task nào khớp "${REQUESTED}" trên board.`
      : 'Board không còn task Backlog nào.',
  }
}

log(`📌 Task: ${pick.title}${pick.claimed ? ' (đã set Đang làm)' : ' (⚠️ chưa claim được)'}`)

const TASK_CTX = `
TASK ĐANG LÀM (từ Notion board): ${pick.title}
- Trang Notion: ${pick.pageUrl || pick.pageId}
- Ưu tiên: ${pick.uuTien || '?'} | Giai đoạn: ${pick.giaiDoan || '?'} | Deadline: ${pick.deadline || 'không có'}
- TIÊU CHÍ XONG KHI: ${pick.ghiChu || '(không ghi — suy ra từ SPEC §3)'}
${pick.pageBody ? `\nGhi chú thêm trên trang task:\n${pick.pageBody}` : ''}
`.trim()

// Helper: mọi lần ghi ngược về Notion đều qua đây.
function notionWrite(label, instruction) {
  return agent(
    `${NOTION_CTX}

Bạn chỉ làm việc với Notion. KHÔNG đọc/sửa file code.
Trang task: ${pick.pageUrl || pick.pageId} (pageId: ${pick.pageId})
Tên task: ${pick.title}

${instruction}

Xong thì trả về 1 dòng xác nhận đã làm gì.`,
    { label, phase: 'Cập nhật Notion' }
  )
}

// ─────────────────────────────────────────────────────────────
phase('Scope gate')

const scope = await agent(
  `${CONTEXT}

${TASK_CTX}

${PROHIBITIONS}

Bạn là scope gate. KHÔNG sửa file nào. Đọc SPEC.md (§3 MUST, §4 NICE, §5 NEVER)
và docs/TECHNICAL_SPEC.md, rồi trả lời: task trên có được phép build ngay không?

- verdict=reject nếu task đụng bất kỳ mục nào trong SPEC §5 NEVER.
- verdict=ask nếu task cần: thêm thư viện mới, đổi schema DB, đổi contract interface,
  hoặc đụng file dùng chung mà spec chưa chốt.
- verdict=proceed nếu rõ ràng nằm trong MUST/NICE và làm được với stack đã chốt (SPEC §6).

Cũng liệt kê file nhiều khả năng phải chạm.`,
  { label: 'scope-gate', schema: SCOPE_SCHEMA }
)

if (!scope || scope.verdict === 'reject') {
  const why = scope ? scope.reason : 'scope gate thất bại'
  log(`❌ REJECT: ${why}`)
  phase('Cập nhật Notion')
  await notionWrite(
    'notion:reject',
    `Task này bị scope gate CHẶN vì đụng mục NEVER trong SPEC §5.

Lý do: ${why}
Mục NEVER bị đụng: ${((scope && scope.neverViolations) || []).join('; ') || 'xem lý do'}

Làm 2 việc:
1. Set "Trạng thái" về "Backlog" (trả lại trạng thái cũ, vì không build gì cả).
2. Tạo comment trên trang task (notion-create-comment) nêu rõ lý do bị chặn và
   đề nghị T thu hẹp scope. Viết tiếng Việt, ngắn gọn.`
  )
  return {
    stopped: 'reject',
    task: pick.title,
    notionPage: pick.pageUrl,
    reason: why,
    neverViolations: (scope && scope.neverViolations) || [],
    message: 'Task đụng NEVER trong SPEC §5. Không build. Đã trả về Backlog + comment trên Notion.',
  }
}

if (scope.verdict === 'ask') {
  log(`⏸️ ASK: ${scope.reason}`)
  phase('Cập nhật Notion')
  await notionWrite(
    'notion:ask',
    `Task này cần T quyết trước khi build.

Lý do: ${scope.reason}
Câu hỏi cần T trả lời:
${(scope.questionsForT || []).map((q, i) => `${i + 1}. ${q}`).join('\n')}

Làm 2 việc:
1. Set "Trạng thái" về "Backlog" (chưa build được).
2. Tạo comment trên trang task (notion-create-comment) liệt kê đúng các câu hỏi trên.
   Viết tiếng Việt, ngắn gọn.`
  )
  return {
    stopped: 'ask',
    task: pick.title,
    notionPage: pick.pageUrl,
    reason: scope.reason,
    questionsForT: scope.questionsForT || [],
    message: 'Cần T quyết trước khi build. Đã trả về Backlog + comment câu hỏi trên Notion.',
  }
}

log(`✅ Scope OK — ${scope.milestone || 'không map milestone'}: ${scope.reason}`)

// ─────────────────────────────────────────────────────────────
phase('Plan')

const plan = await agent(
  `${CONTEXT}

${TASK_CTX}

${INVARIANTS}

${PROHIBITIONS}

Scope gate đã duyệt. Spec liên quan: ${scope.specRefs.join(', ')}.
File dự kiến chạm: ${(scope.filesLikelyTouched || []).join(', ') || 'chưa rõ'}.

Bạn là architect. KHÔNG sửa file nào. Đọc code hiện có ở các file liên quan rồi lập kế hoạch
build ngắn gọn, bám sát docs/TECHNICAL_SPEC.md và đáp ứng đúng TIÊU CHÍ XONG KHI ở trên.
Ưu tiên đường ngắn nhất để luồng demo chạy được. Nêu rõ T test tay thế nào.`,
  { label: 'plan', schema: PLAN_SCHEMA }
)

log(`📋 Plan: ${plan.steps.length} bước, ${plan.files.length} file`)

// ─────────────────────────────────────────────────────────────
phase('Build')

// Builder là agent DUY NHẤT được ghi file — không fan-out ở đây để tránh xung đột.
const buildReport = await agent(
  `${CONTEXT}

${TASK_CTX}

${INVARIANTS}

${PROHIBITIONS}

Bạn là builder chính. Thực hiện task theo kế hoạch sau:

BƯỚC:
${plan.steps.map((s, i) => `${i + 1}. ${s}`).join('\n')}

FILE DỰ KIẾN:
${plan.files.join('\n')}

RỦI RO CẦN TRÁNH:
${(plan.risks || []).join('\n') || '(không có)'}

Convention: TypeScript strict, không any trừ bất khả kháng. Component PascalCase, 1 file 1 component.
Server actions cho mutation. Mọi call API/chain phải có try/catch + toast lỗi thân thiện — app không
được trắng màn hình. Amount luôn xử lý dạng atomic string (USDC 6 decimals), KHÔNG dùng float.
Event indexing phải idempotent theo (txHash, logIndex).

Viết code thật, chạy được. KHÔNG commit. KHÔNG đụng Notion.
Trả về: danh sách file đã tạo/sửa + tóm tắt 1 dòng mỗi file.`,
  { label: 'build' }
)

// ─────────────────────────────────────────────────────────────
const LENSES = [
  {
    key: 'privacy-onchain',
    prompt: `Soát BẤT BIẾN #1: phone/email có bị lộ ra onchain, calldata, events, hoặc client-visible logs không?
Kiểm cả: giá trị thô lọt vào contract args, event fields, console.log, response API trả về client,
error message, URL query param, và alias hash KHÔNG salt (hash email trần vẫn brute-force được).
Chỉ encrypted value + blind index được nằm trong DB.`,
  },
  {
    key: 'settle-once',
    prompt: `Soát BẤT BIẾN #4: claim settle/refund có đúng 1 lần không? Kiểm state machine ClaimStatus,
reentrancy, thứ tự check-effects-interactions, và trường hợp settle sau expiry / refund trước expiry.
Cũng kiểm: admin có đường nào rút được escrow balance không?`,
  },
  {
    key: 'refund-sender',
    prompt: `Soát BẤT BIẾN #3: refund có luôn về đúng sender đã ghi trong claim không?
Kiểm xem có đường nào khiến refund đi tới msg.sender hoặc địa chỉ do caller truyền vào thay vì
claim.sender đã lưu.`,
  },
  {
    key: 'auth-replay',
    prompt: `Soát BẤT BIẾN #5: ClaimAuthorization có replay được không? Kiểm EIP-712 domain separator
(chainId, verifying contract), deadline, nonce, và việc bind claimId+recipient. Một chữ ký cho claim A
có dùng lại cho claim B / recipient khác / chain khác được không?`,
  },
  {
    key: 'no-backend-signing',
    prompt: `Soát BẤT BIẾN #2: backend có ký thay user ở đâu không? Backend chỉ được CHUẨN BỊ transaction.
Kiểm xem có private key của user nào nằm server-side, có endpoint nào tự submit tx thay user không.
Verifier signature cho claim authorization là hợp lệ (đó là attestation, không phải ký thay user) —
nhưng key của verifier phải từ env, không hardcode.`,
  },
  {
    key: 'demo-flow',
    prompt: `Soát LUỒNG DEMO (SPEC §2): thay đổi này có làm vỡ bước nào trong video 3 phút không?
Tìm crash, trắng màn hình, unhandled promise rejection, thiếu try/catch quanh call API/chain,
float dùng cho amount thay vì atomic string, indexer không idempotent theo (txHash, logIndex).`,
  },
  {
    key: 'prohibitions',
    prompt: `Soát mục CẤM: builder có (a) thêm thư viện mới vào package.json/foundry.toml không,
(b) đổi schema DB hoặc contract interface không, (c) refactor file ngoài phạm vi task không,
(d) hardcode private key/API key thay vì dùng env không, (e) tự commit không?
Chạy \`git status\` và \`git diff\` để kiểm.`,
  },
]

// Barrier có chủ đích: cần TOÀN BỘ findings trước khi quyết fix, và cần dedup chéo lens.
phase('Review')
const reviews = await parallel(
  LENSES.map((lens) => () =>
    agent(
      `${CONTEXT}

${TASK_CTX}

${INVARIANTS}

Builder vừa xong task. Báo cáo của builder:
${buildReport}

Bạn là REVIEWER. KHÔNG sửa file. KHÔNG đụng Notion. Đọc diff (\`git diff\`, \`git status\`) và code liên quan.

${lens.prompt}

Chỉ báo vấn đề THẬT: bug, crash, edge case vỡ luồng demo, lỗ hổng security.
KHÔNG báo: style, naming, thiếu test coverage, "nên refactor" — đây là hackathon.
Không có vấn đề thì trả findings rỗng. Đừng bịa ra để có cái báo.`,
      { label: `review:${lens.key}`, phase: 'Review', schema: FINDINGS_SCHEMA }
    )
  )
)

const allFindings = reviews.filter(Boolean).flatMap((r) => r.findings || [])
const reds = allFindings.filter((f) => f.severity === 'red')
const yellows = allFindings.filter((f) => f.severity === 'yellow')

log(`🔍 Review: ${reds.length} 🔴 / ${yellows.length} 🟡`)

// ─────────────────────────────────────────────────────────────
phase('Verify')

// Phản biện từng 🔴 — findings sai làm fix loop phá code đang chạy được.
const verified = await parallel(
  reds.map((f) => () =>
    agent(
      `${CONTEXT}

Một reviewer báo finding sau. Việc của bạn là PHẢN BIỆN nó — cố chứng minh nó SAI.

File: ${f.file}${f.line ? `:${f.line}` : ''}
Vấn đề: ${f.issue}
Đề xuất sửa: ${f.fix}

Đọc code thật tại vị trí đó. Finding có tái hiện được không? Có input/state cụ thể nào
làm nó xảy ra thật không, hay reviewer đọc nhầm?

refuted=true nếu là báo nhầm, không tái hiện được, hoặc bạn KHÔNG CHẮC.
refuted=false chỉ khi bạn chỉ ra được kịch bản cụ thể khiến nó vỡ thật.`,
      { label: `verify:${f.file}`, phase: 'Verify', schema: VERDICT_SCHEMA }
    ).then((v) => ({ ...f, verdict: v }))
  )
)

const confirmed = verified.filter(Boolean).filter((f) => f.verdict && !f.verdict.refuted)
const dropped = verified.filter(Boolean).filter((f) => f.verdict && f.verdict.refuted)

if (dropped.length) log(`🗑️ Loại ${dropped.length} finding báo nhầm`)
log(`🔴 Confirmed: ${confirmed.length}`)

// ─────────────────────────────────────────────────────────────
phase('Fix')

let fixReport = null
if (confirmed.length) {
  fixReport = await agent(
    `${CONTEXT}

${TASK_CTX}

${INVARIANTS}

${PROHIBITIONS}

Các vấn đề 🔴 sau đã được xác nhận là THẬT trên code bạn vừa build. Sửa hết:

${confirmed
  .map(
    (f, i) =>
      `${i + 1}. [${f.file}${f.line ? `:${f.line}` : ''}] ${f.issue}
   Cách sửa đề xuất: ${f.fix}
   Verifier xác nhận: ${f.verdict.reason}`
  )
  .join('\n\n')}

Sửa đúng những chỗ này, không refactor thêm. KHÔNG đụng Notion.
Trả về: mỗi vấn đề đã sửa thế nào, 1 dòng.`,
    { label: 'fix-reds' }
  )
} else {
  log('✅ Không có 🔴 nào — bỏ qua Fix')
}

// ─────────────────────────────────────────────────────────────
phase('Gate')

const gate = await agent(
  `${CONTEXT}

${TASK_CTX}

Chạy gate cho task vừa build. Xác định phần nào bị đụng rồi chạy đúng lệnh:
- Nếu có sửa contracts/ → \`cd ${REPO}/contracts && forge test\`
- Nếu có sửa apps/api/ → \`cd ${REPO}/apps/api && npm run build\`
- Nếu có sửa apps/mobile/ → \`cd ${REPO}/apps/mobile && npm run typecheck\`
- Sửa cả hai → chạy cả hai.
- Nếu thư mục chưa tồn tại (repo mới scaffold), báo passed=true và ghi rõ vào commandsRun
  là "bỏ qua: thư mục chưa tồn tại".

Dùng \`git status\` để biết phần nào bị đụng. KHÔNG sửa code để lệnh pass — chỉ chạy và báo.
KHÔNG đụng Notion. Nếu fail, dán output lỗi thật (cắt gọn phần quan trọng).`,
  { label: 'gate', schema: GATE_SCHEMA }
)

if (!gate.passed) log(`❌ Gate FAIL: ${gate.commandsRun.join(', ')}`)
else log(`✅ Gate pass: ${gate.commandsRun.join(', ')}`)

// ─────────────────────────────────────────────────────────────
phase('Cập nhật Notion')

const fmtFindings = (list, withVerdict) =>
  list.length
    ? list
        .map(
          (f) =>
            `- \`${f.file}${f.line ? `:${f.line}` : ''}\` — ${f.issue}${
              withVerdict && f.verdict ? ` (verifier: ${f.verdict.reason})` : ''
            }`
        )
        .join('\n')
    : '- (không có)'

const workLog = `
## 🤖 Build log — ${scope.milestone || pick.title}

**Kết quả gate:** ${gate.passed ? '✅ PASS' : '❌ FAIL'} — \`${gate.commandsRun.join('`, `')}\`
${gate.passed ? '' : `\n**Lỗi gate:**\n\`\`\`\n${(gate.failureOutput || '').slice(0, 1500)}\n\`\`\`\n`}
**Spec liên quan:** ${scope.specRefs.join(', ')}

### Đã build
${buildReport}

${fixReport ? `### 🔴 Đã sửa sau review\n${fixReport}\n` : '### Review\nKhông có 🔴 nào.\n'}
### 🟡 Còn mở (chưa sửa — T quyết)
${fmtFindings(yellows, false)}

${dropped.length ? `### Findings bị loại (verifier xác định báo nhầm)\n${fmtFindings(dropped, true)}\n` : ''}
### 👉 T test tay
${plan.manualTest || '(plan không nêu — tự test luồng liên quan)'}

> Chưa commit. T test tay xong thì tự commit và set Trạng thái = Xong.
`.trim()

const notionResult = await notionWrite(
  'notion:log',
  `Build đã xong. Làm 2 việc:

1. Dùng notion-update-page với command="insert_content", position={"type":"end"} để CHÈN THÊM
   (không ghi đè) log dưới đây vào cuối trang task.

2. Set "Trạng thái" = ${
    gate.passed
      ? '"Chờ review" (build xong, gate pass — chờ T test tay)'
      : '"Đang làm" (giữ nguyên vì gate FAIL, chưa xong)'
  }.
   TUYỆT ĐỐI KHÔNG set "Xong" — chỉ T được set.

Log cần chèn:

---
${workLog}
---`
)

return {
  task: pick.title,
  notionPage: pick.pageUrl,
  notionStatus: gate.passed ? 'Chờ review' : 'Đang làm (gate fail)',
  notionUpdate: notionResult,
  milestone: scope.milestone,
  specRefs: scope.specRefs,
  doneWhen: pick.ghiChu,
  build: buildReport,
  fix: fixReport,
  redsConfirmed: confirmed.map((f) => ({ file: f.file, line: f.line, issue: f.issue, fix: f.fix })),
  redsDropped: dropped.map((f) => ({ file: f.file, issue: f.issue, why: f.verdict.reason })),
  yellowsOpen: yellows.map((f) => ({ file: f.file, line: f.line, issue: f.issue, fix: f.fix })),
  gate,
  manualTest: plan.manualTest,
  note: 'Chưa commit — T test tay rồi tự commit và set Xong trên board.',
}
