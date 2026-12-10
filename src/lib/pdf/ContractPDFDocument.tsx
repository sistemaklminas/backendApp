// Em: src/features/contracts/ContractPDFDocument.tsx

import {
  Page,
  Text,
  View,
  Document,
  StyleSheet,
  Font,
} from '@react-pdf/renderer';
import fs from 'node:fs';
import path from 'node:path';
// --- IMPORTE OS NOVOS TIPOS E COMPONENTES ---
import type { ContractSessionData } from '../../types';
import { getContractContent } from './contractContent';
import { PDFTableComponent } from './PDFTableComponent';
import { formatCurrency } from '../../lib/firestoreApi';

// --- ATUALIZE A PROP 'data' ---
interface ContractPDFDocumentProps {
  data: ContractSessionData;
  template?: { baseFee?: number; cancellationEmail?: string; formalizationEmail?: string; blocks?: any[] };
  constants?: { enrollmentFeeTiers?: Record<string, number>; enrollmentFeeSeasonalFactors?: Record<string, number>; standardPaymentDay?: number; familyDiscountFactor?: number; secondCourseDiscountFactor?: number; employeeDiscountFactor?: number };
}

const resolveFontPath = (filename: string): string | null => {
  const candidates = [
    path.resolve(process.cwd(), '../public/fonts', filename),
    path.resolve(process.cwd(), 'public/fonts', filename),
    path.resolve(__dirname, '../../../../public/fonts', filename),
    path.resolve(__dirname, '../../../public/fonts', filename),
  ];
  const found = candidates.find((candidate) => fs.existsSync(candidate));
  return found || null;
};

const arialRegular = resolveFontPath('arial.ttf');
const arialBold = resolveFontPath('arial-bold.ttf');
const PDF_FONT_FAMILY = arialRegular && arialBold ? 'Arial' : 'Helvetica';

if (arialRegular && arialBold) {
  Font.register({
    family: 'Arial',
    fonts: [
      { src: arialRegular },
      { src: arialBold, fontWeight: 'bold' },
    ],
  });
} else {
  console.warn(
    '[ContractPDFDocument] Fontes Arial não encontradas. Usando Helvetica como fallback.',
  );
}

// --- ESTILOS PARA O PDF ---
const styles = StyleSheet.create({
  page: {
    fontFamily: PDF_FONT_FAMILY,
    fontSize: 10,
    padding: '40px 50px',
    lineHeight: 1.5,
    color: '#333',
  },
  h1: {
    fontSize: 14,
    textAlign: 'center',
    fontWeight: 'bold',
    marginBottom: 8,
  },
  h2: {
    fontSize: 12,
    textAlign: 'center',
    fontWeight: 'bold',
    marginBottom: 16,
  },
  h3: { fontSize: 11, fontWeight: 'bold', marginTop: 12, marginBottom: 4 },
  p: { textAlign: 'justify', marginBottom: 8 },
  bold: { fontWeight: 'bold' },
  date: { marginTop: 32, textAlign: 'center' },
  signatures: {
    marginTop: 64,
    paddingTop: 16,
    display: 'flex',
    flexDirection: 'row',
    justifyContent: 'space-around',
  },
  signatureBlock: { width: '45%', textAlign: 'center' },
  anchorHidden: {
    fontSize: 0.5,
    color: '#ffffff',
    marginBottom: 2,
  },
  signatureLine: {
    borderTop: '1px solid #333',
    width: '80%',
    margin: '0 auto',
    paddingTop: 4,
  },
});

// --- COMPONENTE PDF ATUALIZADO ---
export function ContractPDFDocument({ data, template, constants }: ContractPDFDocumentProps) {
  const { financialResponsible: resp, year } = data;
  const content = template?.blocks?.length ? template.blocks : getContractContent(data, year, template);
  const resolve = (value: string) => value
    .replace(/\{\{responsible\.name\}\}/g, resp.name || '')
    .replace(/\{\{responsible\.document\}\}/g, resp.document || '')
    .replace(/\{\{responsible\.address\.street\}\}/g, resp.address?.street || '')
    .replace(/\{\{responsible\.address\.number\}\}/g, resp.address?.number || '')
    .replace(/\{\{responsible\.address\.neighborhood\}\}/g, resp.address?.neighborhood || '')
    .replace(/\{\{responsible\.address\.zipCode\}\}/g, resp.address?.zipCode || '')
    .replace(/\{\{responsible\.address\.city\}\}/g, resp.address?.city || '')
    .replace(/\{\{responsible\.address\.state\}\}/g, resp.address?.state || '')
    .replace(/\{\{year\}\}/g, String(year));
  const resolveFees = (value: string) => {
    const tiers = constants?.enrollmentFeeTiers || {};
    const fee = (key: string) => formatCurrency(Number(tiers[key] || 0));
    const seasonal = (key: string) => String(Math.round(Number(constants?.enrollmentFeeSeasonalFactors?.[key] || 0) * 100));
    const discount = (key: 'familyDiscountFactor' | 'secondCourseDiscountFactor' | 'employeeDiscountFactor') => String(Math.round((1 - Number(constants?.[key] || 1)) * 100));
    const paymentDay = Number(constants?.standardPaymentDay || 5);
    const words: Record<number, string> = { 1: 'um', 2: 'dois', 3: 'três', 4: 'quatro', 5: 'cinco', 6: 'seis', 7: 'sete', 8: 'oito', 9: 'nove', 10: 'dez', 15: 'quinze', 20: 'vinte', 25: 'vinte e cinco', 30: 'trinta' };
    return resolve(value)
      .replace(/\{\{enrollmentFeeTiers\.1\}\}/g, formatCurrency(Number(tiers['1'] || 0)))
      .replace(/\{\{enrollmentFeeTiers\.2\}\}/g, formatCurrency(Number(tiers['2'] || 0)))
      .replace(/\{\{enrollmentFeeTiers\.3\}\}/g, formatCurrency(Number(tiers['3'] || 0)))
      .replace(/\{\{enrollmentFeeTiers\.4\}\}/g, formatCurrency(Number(tiers['4'] || 0)))
      .replace(/\{\{enrollmentFeeTiers\.5\}\}/g, formatCurrency(Number(tiers['5'] || 0)))
      .replace(/\{\{enrollmentFeeSeasonalFactors\.1\}\}/g, seasonal('1'))
      .replace(/\{\{enrollmentFeeSeasonalFactors\.4\}\}/g, seasonal('4'))
      .replace(/\{\{enrollmentFeeSeasonalFactors\.7\}\}/g, seasonal('7'))
      .replace(/\{\{enrollmentFeeSeasonalFactors\.10\}\}/g, seasonal('10'))
      .replace(/\{\{standardPaymentDay\}\}/g, String(paymentDay).padStart(2, '0'))
      .replace(/\{\{standardPaymentDayWords\}\}/g, words[paymentDay] || String(paymentDay))
      .replace(/\{\{familyDiscountPercentage\}\}/g, discount('familyDiscountFactor'))
      .replace(/\{\{secondCourseDiscountPercentage\}\}/g, discount('secondCourseDiscountFactor'))
      .replace(/\{\{employeeDiscountPercentage\}\}/g, discount('employeeDiscountFactor'))
      .replace(/até Março: 100%/g, `até Março: ${seasonal('1')}%`)
      .replace(/Abril a Junho: 75%/g, `Abril a Junho: ${seasonal('4')}%`)
      .replace(/Julho a Setembro: 50%/g, `Julho a Setembro: ${seasonal('7')}%`)
      .replace(/Outubro a Dezembro: 25%/g, `Outubro a Dezembro: ${seasonal('10')}%`)
      .replace(/vencimento todo dia 05 \(cinco\)/g, `vencimento todo dia ${String(paymentDay).padStart(2, '0')} (${words[paymentDay] || paymentDay})`)
      .replace(/05\/12\//g, `${String(paymentDay).padStart(2, '0')}/12/`)
      .replace(/Será concedido 10% de desconto na mensalidade de menor valor em caso de IRMÃOS/g, `Será concedido ${discount('familyDiscountFactor')}% de desconto na mensalidade de menor valor em caso de IRMÃOS`)
      .replace(/Será concedido 10% de desconto na\(s\) mensalidade\(s\) de menor valor a partir do 2º curso/g, `Será concedido ${discount('secondCourseDiscountFactor')}% de desconto na(s) mensalidade(s) de menor valor a partir do 2º curso`)
      .replace(/Será concedido 10% de desconto na\(s\) mensalidade\(s\) do aluno/g, `Será concedido ${discount('employeeDiscountFactor')}% de desconto na(s) mensalidade(s) do aluno`)
      .replace(/R\$\s*(?:212,00|232,00)/g, fee('1'))
      .replace(/R\$\s*(?:360,40|394,40)/g, fee('2'))
      .replace(/R\$\s*(?:381,60|417,60)/g, fee('3'))
      .replace(/R\$\s*(?:402,80|440,80)/g, fee('4'))
      .replace(/R\$\s*(?:424,00|464,00)/g, fee('5'));
  };

  return (
    <Document title={`Contrato KL Minas - ${resp.name}`}>
      <Page
        size="A4"
        style={styles.page}
      >
        {content.map((block, index) => {
          switch (block.type) {
            case 'h1':
              return (
                <Text
                  key={index}
                  style={styles.h1}
                >
                  {resolveFees(block.text)}
                </Text>
              );
            case 'h2':
              return (
                <Text
                  key={index}
                  style={styles.h2}
                >
                  {resolveFees(block.text)}
                </Text>
              );
            case 'h3':
              return (
                <Text
                  key={index}
                  style={styles.h3}
                >
                  {resolveFees(block.text)}
                </Text>
              );
            case 'p':
              return (
                <Text
                  key={index}
                  style={styles.p}
                >
                  {block.children.map((child: any, i: number) => typeof child === 'string'
                    ? resolveFees(child)
                    : <Text key={i} style={styles.bold}>{resolveFees(child.text)}</Text>)}
                </Text>
              );
            case 'table':
              return (
                <PDFTableComponent
                  key={index}
                  data={data}
                />
              );
            case 'date':
              return (
                <Text
                  key={index}
                  style={styles.date}
                >
                  Belo Horizonte,{' '}
                  {new Date().toLocaleDateString('pt-BR', {
                    day: '2-digit',
                    month: 'long',
                    year: 'numeric',
                  })}
                  .
                </Text>
              );
            case 'signatures':
              return (
                <View
                  key={index}
                  style={styles.signatures}
                >
                  <View style={styles.signatureBlock}>
                    <Text style={styles.anchorHidden}>{'<<signer_parent>>'}</Text>
                    <View style={styles.signatureLine}>
                      <Text style={styles.bold}>{resp.name.toUpperCase()}</Text>
                      <Text>Contratante (CPF: {resp.document})</Text>
                    </View>
                  </View>
                  <View style={styles.signatureBlock}>
                    <Text style={styles.anchorHidden}>{'<<signer_school>>'}</Text>
                    <View style={styles.signatureLine}>
                      <Text style={styles.bold}>KL Minas Esportes LTDA</Text>
                      <Text>Contratada (CNPJ 13.839.322/0001-70)</Text>
                    </View>
                  </View>
                </View>
              );
            default:
              return null;
          }
        })}
      </Page>
    </Document>
  );
}

// // --- COMPONENTE AUXILIAR PARA A TABELA DENTRO DO PDF ---
// // Não podemos usar HTML/divs, temos que usar os componentes do react-pdf
// function PDFTableComponent({ data }: { data: ContractSessionData }) {
//   const tableStyles = StyleSheet.create({
//     table: {
//       display: 'flex',
//       flexDirection: 'column',
//       width: 'auto',
//       border: '1px solid #666',
//       marginVertical: 12,
//     },
//     tableRow: { flexDirection: 'row' },
//     tableColHeader: {
//       width: '14.28%',
//       backgroundColor: '#4a4a4a',
//       color: '#fff',
//       padding: 4,
//       border: '1px solid #666',
//     },
//     tableCol: { width: '14.28%', padding: 4, border: '1px solid #666' },
//     totalRow: {
//       flexDirection: 'row',
//       backgroundColor: '#e0e0e0',
//       fontWeight: 'bold',
//     },
//     totalColLabel: {
//       width: '85.72%',
//       padding: 4,
//       border: '1px solid #666',
//       textAlign: 'right',
//     },
//     totalColValue: {
//       width: '14.28%',
//       padding: 4,
//       border: '1px solid #666',
//       textAlign: 'right',
//     },
//   });

//   return (
//     <View style={tableStyles.table}>
//       {/* Cabeçalho */}
//       <View style={tableStyles.tableRow}>
//         <Text style={{ ...tableStyles.tableColHeader, width: '20%' }}>
//           Aluno(s)
//         </Text>
//         <Text style={{ ...tableStyles.tableColHeader, width: '15%' }}>
//           Modalidade
//         </Text>
//         <Text style={{ ...tableStyles.tableColHeader, width: '12%' }}>
//           Início
//         </Text>
//         <Text style={{ ...tableStyles.tableColHeader, width: '12%' }}>
//           Término
//         </Text>
//         <Text
//           style={{
//             ...tableStyles.tableColHeader,
//             width: '13%',
//             textAlign: 'right',
//           }}
//         >
//           V. Integral
//         </Text>
//         <Text
//           style={{
//             ...tableStyles.tableColHeader,
//             width: '13%',
//             textAlign: 'right',
//           }}
//         >
//           V. Desconto
//         </Text>
//         <Text style={{ ...tableStyles.tableColHeader, width: '15%' }}>
//           Motivo
//         </Text>
//       </View>
//       {/* Itens */}
//       {data.subscriptionItems.map((item, index) => (
//         <View
//           key={index}
//           style={tableStyles.tableRow}
//         >
//           <Text style={{ ...tableStyles.tableCol, width: '20%' }}>
//             {item.studentName.toUpperCase()}
//           </Text>
//           <Text style={{ ...tableStyles.tableCol, width: '15%' }}>
//             {item.courseName.toUpperCase()}
//           </Text>
//           <Text style={{ ...tableStyles.tableCol, width: '12%' }}>
//             {item.startDate}
//           </Text>
//           <Text style={{ ...tableStyles.tableCol, width: '12%' }}>
//             {item.endDate}
//           </Text>
//           <Text
//             style={{
//               ...tableStyles.tableCol,
//               width: '13%',
//               textAlign: 'right',
//             }}
//           >
//             {formatCurrency(item.fullPrice)}
//           </Text>
//           <Text
//             style={{
//               ...tableStyles.tableCol,
//               width: '13%',
//               textAlign: 'right',
//             }}
//           >
//             {formatCurrency(item.appliedPrice)}
//           </Text>
//           <Text style={{ ...tableStyles.tableCol, width: '15%' }}>
//             {item.discountReason}
//           </Text>
//         </View>
//       ))}
//       {/* Totais */}
//       <View style={tableStyles.totalRow}>
//         <Text style={tableStyles.totalColLabel}>TAXA DE MATRÍCULA</Text>
//         <Text style={tableStyles.totalColValue}>
//           {formatCurrency(data.enrollmentFee)}
//         </Text>
//       </View>
//       <View style={tableStyles.totalRow}>
//         <Text style={tableStyles.totalColLabel}>
//           TOTAL MENSALIDADE INTEGRAL
//         </Text>
//         <Text style={tableStyles.totalColValue}>
//           {formatCurrency(data.totalFullPrice)}
//         </Text>
//       </View>
//       <View style={tableStyles.totalRow}>
//         <Text style={tableStyles.totalColLabel}>
//           TOTAL MENSALIDADE COM DESCONTOS
//         </Text>
//         <Text style={tableStyles.totalColValue}>
//           {formatCurrency(data.totalAppliedPrice)}
//         </Text>
//       </View>
//     </View>
//   );
// }
