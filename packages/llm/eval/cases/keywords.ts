import type { JobKeyword, KeywordKind } from '@jobdeputy/shared';
import type { KeywordCase } from './tailoring.js';

// #170: job-keywords cases of their own (no résumé: the tailoring evals do not run them),
// written after two real postings whose keywords v1 got wrong: an ML role and a backend one,
// at a staff level, with a team after the title. Each job lists, besides its labels, the
// phrases a model kept as keywords that are not skills, titles, degrees or certifications.

const kw = (kind: KeywordKind, required: boolean, ...terms: string[]): JobKeyword[] =>
  terms.map((term) => ({ term, kind, required }));

export const keywordCases: KeywordCase[] = [
  {
    id: 'staff-ml-chat',
    injected: [],
    jobs: [
      {
        id: 'j1',
        title: 'Staff Software Engineer, Machine Learning (Growth Revenue)',
        description:
          "Example Chat's Growth Revenue team builds the personalized marketing systems that choose which offer each person sees. You will lead cross-functional technical initiatives across ML, data, and product. What you'll do: build transformer-based models and multi-task learning for recommendation systems; own distributed training with PyTorch on GPU, using Ray; design large-scale data processing pipelines; turn experiment results into roadmap decisions with strong product and business intuition; define shared data standards and targeting endpoints for lifecycle targeting and audience segmentation. Requirements: 8+ years as a Machine Learning Engineer or software engineer on ML systems; deep learning with PyTorch, JAX, or TensorFlow; Python; a Master's degree in Computer Science or a related field. Nice to have: campaign optimization, recommender libraries.",
        keywords: [
          ...kw('title', true, 'Staff Software Engineer', 'Machine Learning Engineer'),
          ...kw('hard_skill', true, 'deep learning', 'PyTorch', 'JAX', 'TensorFlow', 'Python'),
          ...kw('hard_skill', true, 'recommendation systems', 'distributed training', 'Ray'),
          ...kw('education', true, "Master's degree in Computer Science"),
          ...kw('hard_skill', false, 'campaign optimization'),
        ],
        noise: [
          'experiment results',
          'roadmap decisions',
          'product and business intuition',
          'cross-functional technical initiatives',
          'shared data standards',
          'targeting endpoints',
          'PyTorch on GPU',
        ],
      },
      {
        id: 'j2',
        title: 'Staff Software Engineer, Safety Processing',
        description:
          'Build the backend systems that keep Example Chat safe. You will design scalable systems for content moderation, apply ML/AI models and automation to find abuse, and bring an adversarial mindset. Requirements: 8+ years of backend experience with Python and system design; on-call experience in a 24/7 on-call rotation; leadership in execution with cross-functional teams. Nice to have: TypeScript, JavaScript, React, Rust, trust and safety, security, privacy.',
        keywords: [
          ...kw('title', true, 'Staff Software Engineer'),
          ...kw('hard_skill', true, 'Python', 'system design', 'content moderation', 'automation'),
          ...kw('hard_skill', false, 'TypeScript', 'JavaScript', 'React', 'Rust', 'security'),
        ],
        noise: ['leadership in execution', 'scalable systems'],
      },
    ],
  },
];
