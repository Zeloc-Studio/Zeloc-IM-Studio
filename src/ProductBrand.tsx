import logo from './assets/zeloc-logo.png?inline';

export const productName = 'Zeloc I&M Studio';
export const productNameZh = '载流子 仪器与测量 工作台';
export const productLogo = logo;

export function ProductBrand({ startup = false, subtitle }: { startup?: boolean; subtitle?: string }) {
  return (
    <div className="brand">
      <img className="brand-mark" src={productLogo} alt="" />
      {startup ? <h1>{productName}</h1> : subtitle ? (
        <span className="brand-label">
          <span lang="en">{productName}</span>
          <span className="brand-subtitle">{subtitle}</span>
        </span>
      ) : <span>{productName}</span>}
    </div>
  );
}
