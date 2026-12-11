import type { KeyboardEvent } from 'react';

/**
 * 皮肤科复诊：面部/身体部位选择图。
 * 纯内联属性 SVG + hex 颜色，保证 html-to-image 长图导出不丢失；
 * 导出模式（onToggle 未传）下仅静态呈现选中部位。
 */
export const DERM_REGIONS = ['额头', '双颊', '鼻翼', '下颌', '躯干', '四肢'] as const;
export const DERM_SYMPTOMS = ['泛红', '脱屑', '丘疹', '瘙痒'] as const;

interface DermBodyMapSvgProps {
  selected: string[];
  onToggle?: (region: string) => void;
}

const IDLE_FILL = '#f1f5f9';
const IDLE_STROKE = '#cbd5e1';
const ACTIVE_FILL = '#fecdd3';
const ACTIVE_STROKE = '#e11d48';
const IDLE_TEXT = '#64748b';
const ACTIVE_TEXT = '#9f1239';

export default function DermBodyMapSvg({
  selected,
  onToggle,
}: DermBodyMapSvgProps) {
  const interactive = Boolean(onToggle);

  const regionProps = (region: string) => {
    const active = selected.includes(region);
    return {
      'data-derm-region': region,
      'aria-pressed': active,
      role: interactive ? 'button' : undefined,
      tabIndex: interactive ? 0 : undefined,
      'aria-label': `${region}${active ? '（已选中）' : ''}`,
      onClick: interactive ? () => onToggle?.(region) : undefined,
      onKeyDown: interactive
        ? (event: KeyboardEvent<SVGGElement>) => {
            if (event.key === 'Enter' || event.key === ' ') {
              event.preventDefault();
              onToggle?.(region);
            }
          }
        : undefined,
      style: { cursor: interactive ? 'pointer' : 'default', outline: 'none' },
      fill: active ? ACTIVE_FILL : IDLE_FILL,
      stroke: active ? ACTIVE_STROKE : IDLE_STROKE,
      textFill: active ? ACTIVE_TEXT : IDLE_TEXT,
    };
  };

  const forehead = regionProps('额头');
  const cheeks = regionProps('双颊');
  const nose = regionProps('鼻翼');
  const jaw = regionProps('下颌');
  const trunk = regionProps('躯干');
  const limbs = regionProps('四肢');

  const shape = (props: ReturnType<typeof regionProps>) => ({
    fill: props.fill,
    stroke: props.stroke,
    strokeWidth: 1.2,
  });
  const label = (props: ReturnType<typeof regionProps>) => ({
    fill: props.textFill,
    fontSize: 9,
    fontWeight: 700 as const,
    textAnchor: 'middle' as const,
    pointerEvents: 'none' as const,
  });
  const groupAttrs = (props: ReturnType<typeof regionProps>) => ({
    'data-derm-region': props['data-derm-region'],
    'aria-pressed': props['aria-pressed'],
    role: props.role,
    tabIndex: props.tabIndex,
    'aria-label': props['aria-label'],
    onClick: props.onClick,
    onKeyDown: props.onKeyDown,
    style: props.style,
  });

  return (
    <svg
      data-derm-body-map
      viewBox="0 0 320 190"
      width="100%"
      xmlns="http://www.w3.org/2000/svg"
      style={{ display: 'block', maxWidth: 320, margin: '0 auto' }}
      role="img"
      aria-label={`皮肤部位选择图，已选：${selected.length > 0 ? selected.join('、') : '无'}`}
    >
      {/* 面部轮廓 */}
      <ellipse
        cx={82}
        cy={88}
        rx={54}
        ry={66}
        fill="#ffffff"
        stroke="#cbd5e1"
        strokeWidth={1.4}
      />
      <g {...groupAttrs(forehead)}>
        <ellipse cx={82} cy={46} rx={34} ry={14} {...shape(forehead)} />
        <text x={82} y={49} {...label(forehead)}>
          额头
        </text>
      </g>
      <g {...groupAttrs(cheeks)}>
        <ellipse cx={48} cy={92} rx={12} ry={16} {...shape(cheeks)} />
        <ellipse cx={116} cy={92} rx={12} ry={16} {...shape(cheeks)} />
        <text x={48} y={95} {...label(cheeks)} fontSize={8}>
          颊
        </text>
        <text x={116} y={95} {...label(cheeks)} fontSize={8}>
          颊
        </text>
      </g>
      <g {...groupAttrs(nose)}>
        <ellipse cx={82} cy={97} rx={9} ry={11} {...shape(nose)} />
        <text x={82} y={100} {...label(nose)} fontSize={7.5}>
          鼻翼
        </text>
      </g>
      <g {...groupAttrs(jaw)}>
        <ellipse cx={82} cy={134} rx={24} ry={12} {...shape(jaw)} />
        <text x={82} y={137} {...label(jaw)}>
          下颌
        </text>
      </g>
      <text x={82} y={178} textAnchor="middle" fontSize={9} fill="#94a3b8">
        面部
      </text>

      {/* 身体轮廓（头部仅示意，不可选） */}
      <circle cx={232} cy={32} r={14} fill="#f8fafc" stroke="#cbd5e1" strokeWidth={1.2} />
      <g {...groupAttrs(trunk)}>
        <rect x={210} y={50} width={44} height={64} rx={10} {...shape(trunk)} />
        <text x={232} y={85} {...label(trunk)}>
          躯干
        </text>
      </g>
      <g {...groupAttrs(limbs)}>
        <rect x={196} y={52} width={10} height={48} rx={5} {...shape(limbs)} />
        <rect x={258} y={52} width={10} height={48} rx={5} {...shape(limbs)} />
        <rect x={214} y={118} width={14} height={44} rx={6} {...shape(limbs)} />
        <rect x={236} y={118} width={14} height={44} rx={6} {...shape(limbs)} />
        <text x={232} y={176} {...label(limbs)}>
          四肢
        </text>
      </g>
    </svg>
  );
}