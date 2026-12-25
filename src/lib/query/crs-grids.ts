/** The grids that PROJ 9.1.1 knows, each by its proper names: those that the
 * grid tables of its database name, without the addresses among them and the
 * few with room in their names, and the older height grids of North America
 * that its WKT reader names. PROJ looks such a name up in folders of its own and
 * in the one the server runs in. */
export const GRIDS: ReadonlySet<string> = new Set(`
  100800401.gsb 35160622_47161840_E50_F00.gsb 35160622_47161840_E50_F89.gsb 35160622_47161840_F89_F00.gsb 35160622_47161840_R40_E50.gsb 35160622_47161840_R40_F00.gsb
  35160622_47161840_R40_F89.gsb A66_National_13_09_01.gsb AB_CSRS.DAC ABCSRSV4.GSB ABCSRSV7.GSB AGQG_20191107.gsb AGQG_20201120.gsb alaska alaska.las alaska.los alhpgn.gsb
  alhpgn.las alhpgn.los ARAMCO_AAA-KSAGRF_6.tac arcgp-2006-sk.bin arhpgn.gsb arhpgn.las arhpgn.los at_2019_m.asc at_2019_z.asc at_2019m.asc at_2019z.asc at_bev_AT_GIS_GRID.tif
  at_bev_AT_GIS_GRID_2021_09_28.tif at_bev_GEOID_BESSEL_Oesterreich.tif at_bev_GEOID_GRS80_Oesterreich.tif at_bev_GV_Hoehengrid_plus_Geoid_V2.tif at_bev_GV_Hoehengrid_V1.tif
  AT_GIS_GRID.gsb AT_GIS_GRID_2021_09_28.gsb au_ga_AGQG_20191107.tif au_ga_AGQG_20201120.tif au_ga_AUSGeoid09_V1.01.tif au_ga_AUSGeoid2020_20180201.tif au_ga_AUSGeoid98.tif
  au_icsm_A66_National_13_09_01.tif au_icsm_GDA94_GDA2020_conformal.tif au_icsm_GDA94_GDA2020_conformal_and_distortion.tif au_icsm_GDA94_GDA2020_conformal_christmas_island.tif
  au_icsm_GDA94_GDA2020_conformal_cocos_island.tif au_icsm_National_84_02_07_01.tif auckht1946-nzvd2016.gtx auckland-1946-to-nzvd2016-conversion.csv
  AUSGeoid09_GDA94_V1.01_DOV_windows.gsb AUSGeoid09_V1.01.gsb AUSGeoid09_V1.01.gtx AUSGeoid2020_20180201.gsb AUSGeoid2020_20180201.gtx AUSGeoid98.gtx azhpgn.gsb azhpgn.las
  azhpgn.los ba_2019m.asc ba_2019z.asc BALR2009.gsb BC_27_05.GSB BC_27_98.GSB BC_93_05.GSB BC_93_98.GSB BC_98_05.GSB bd72lb72_etrs89lb08.gsb be_2019_m.asc be_2019_z.asc
  be_2019m.asc be_2019z.asc be_ign_bd72lb72_etrs89lb08.tif be_ign_hBG18.tif BETA2007.gsb bgalt_2019m.asc bgalt_2019z.asc bgneu_2019m.asc bgneu_2019z.asc
  bluff-1955-to-nzvd2016-conversion.csv blufht1955-nzvd2016.gtx br_ibge_CA61_003.tif br_ibge_CA7072_003.tif br_ibge_SAD69_003.tif br_ibge_SAD96_003.tif BWTA2017.gsb CA61_003.gsb
  CA7072_003.gsb ca_nrc_ABCSRSV4.tif ca_nrc_BC_27_05.tif ca_nrc_BC_93_05.tif ca_nrc_CGG2013ai08.tif ca_nrc_CGG2013an83.tif ca_nrc_CGG2013i08.tif ca_nrc_CGG2013n83.tif
  ca_nrc_CQ77SCRS.tif ca_nrc_CRD27_00.tif ca_nrc_CRD93_00.tif ca_nrc_GS7783.tif ca_nrc_HT2_2010v70.tif ca_nrc_HT2_2010v70_CGG2013a.tif ca_nrc_MAY76V20.tif ca_nrc_NA27SCRS.tif
  ca_nrc_NA83SCRS.tif ca_nrc_NAD83v6VG.tif ca_nrc_NAD83v70VG.tif ca_nrc_NB2783v2.tif ca_nrc_NB7783v2.tif ca_nrc_NS778302.tif ca_nrc_ntv1_can.tif ca_nrc_ntv2_0.tif
  ca_nrc_NVI93_05.tif ca_nrc_ON27CSv1.tif ca_nrc_ON76CSv1.tif ca_nrc_ON83CSv1.tif ca_nrc_PE7783V2.tif ca_nrc_SK27-98.tif ca_nrc_SK83-98.tif ca_nrc_TO27CSv1.tif
  ca_que_mern_cq77na83.tif ca_que_mern_na27na83.tif CBGM0811.TXT CGG2013ai08.byn CGG2013ai08.gtx CGG2013an83.byn CGG2013an83.gtx CGG2013i08.gtx CGG2013i83.byn CGG2013n83.byn
  CGG2013n83.gtx CGQ77-98.gsb ch_2019_m.asc ch_2019_z.asc ch_2019m.asc ch_2019z.asc ch_swisstopo_CHENyx06_ETRS.tif ch_swisstopo_CHENyx06a.tif
  ch_swisstopo_chgeo2004_ETRS89_LHN95.tif ch_swisstopo_chgeo2004_ETRS89_LN02.tif ChartDatum_above_Ellipsoid_EUREF89_v2021a.bin ChartDatum_above_Ellipsoid_EUREF89_v2021b.bin
  CHENyx06_ETRS.gsb CHENyx06a.gsb chgeo2004_ETRS.agr chgeo2004_htrans_ETRS.agr cnhpgn.gsb cnhpgn.las cnhpgn.los cohpgn.gsb cohpgn.las cohpgn.los conus conus.las conus.los
  CQ77NA83.GSB cq77na83.gsb CQ77SCRS.GSB CRD27_00.GSB CRD93_00.GSB CRD98_00.GSB cshpgn.gsb cshpgn.las cshpgn.los cvg60.cvb D73_ETRS89_geo.gsb de_2019_m.asc de_2019_z.asc
  de_2019m.asc de_2019z.asc de_adv_BETA2007.tif de_geosn_NTv2_SN.tif de_lgl_bw_BWTA2017.tif de_lgvl_saarland_SeTa2016.tif DIRACC.DAT dk_sdfe_dnn.tif dk_sdfe_dvr90.tif
  dk_sdfe_fvr09.tif dk_sdfe_gvr2000.tif dk_sdfe_gvr2016.tif DLx_ETRS89_geo.gsb dnn.gtx dublht1960-nzvd2016.gtx dunedin-1958-to-nzvd2016-conversion.csv
  dunedin-bluff-1960-to-nzvd2016-conversion.csv duneht1958-nzvd2016.gtx dvr90.gtx ee_2019m.asc ee_2019z.asc egm08_25.gtx EGM08_REDNAP.txt EGM08_REDNAP_Canarias.txt egm96_15.gtx
  emhpgn.gsb emhpgn.las emhpgn.los es_2019m.asc es_2019z.asc es_cat_icgc_100800401.tif es_ign_egm08-rednap-canarias.tif es_ign_egm08-rednap.tif es_ign_SPED2ETV2.tif eshpgn.gsb
  eshpgn.las eshpgn.los ethpgn.gsb ethpgn.las ethpgn.los eur_nkg_nkgrf03vel_realigned.tif eur_nkg_nkgrf17vel.tif fehmarn_geoid10.gri fi_2019m.asc fi_2019z.asc fi_nls_n43_n60.json
  fi_nls_n60_n2000.json fi_nls_ykj_etrs35fin.json FL flhpgn.las flhpgn.los fr_2019m.asc fr_2019z.asc fr_ign_CGVD2013RGSPM06.tif fr_ign_gg10_sbv2.tif fr_ign_gg10_smv2.tif
  fr_ign_ggg00_lsv2.tif fr_ign_ggg00_mgv2.tif fr_ign_ggg00_sbv2.tif fr_ign_ggg00_smv2.tif fr_ign_ggg00v2.tif fr_ign_ggguy15.tif fr_ign_ggker08v2.tif fr_ign_ggm00v2.tif
  fr_ign_ggm04v1.tif fr_ign_ggpf02-Bora.tif fr_ign_ggpf02-Huahine.tif fr_ign_ggpf02-Maiao.tif fr_ign_ggpf02-Maupiti.tif fr_ign_ggpf02-Raiatea.tif fr_ign_ggpf02-Tahaa.tif
  fr_ign_ggpf02-Tupai.tif fr_ign_ggpf05-HivaOa.tif fr_ign_ggpf05-Nuku.tif fr_ign_ggpf08-Fakarava.tif fr_ign_ggpf08-Gambier.tif fr_ign_ggpf08-Hao.tif fr_ign_ggpf08-Mataiva.tif
  fr_ign_ggpf08-Raivavae.tif fr_ign_ggpf08-Reao.tif fr_ign_ggpf08-Rurutu.tif fr_ign_ggpf08-Tikehau.tif fr_ign_ggpf08-Tubuai.tif fr_ign_ggpf10-Moorea.tif fr_ign_ggpf10-Tahiti.tif
  fr_ign_ggspm06v1.tif fr_ign_gr3df97a.tif fr_ign_ntf_r93.tif fr_ign_RAC09.tif fr_ign_RAF09.tif fr_ign_RAF18.tif fr_ign_RAF18b.tif fr_ign_RAF20.tif fr_ign_RAGTBT2016.tif
  fr_ign_RALD2016.tif fr_ign_RALDW842016.tif fr_ign_RALS2016.tif fr_ign_RAMART2016.tif fr_ign_RAMG2016.tif fr_ign_RAR07_bl.tif fr_ign_RASPM2018.tif fvr09.gtx g1999a01.gtx
  g1999a02.gtx g1999a03.gtx g1999a04.gtx g1999h01.gtx g1999p01.gtx g1999u01.bin g1999u01.gtx g1999u02.bin g1999u02.gtx g1999u03.bin g1999u03.gtx g1999u04.bin g1999u04.gtx
  g1999u05.bin g1999u05.gtx g1999u06.bin g1999u06.gtx g1999u07.bin g1999u07.gtx g1999u08.bin g1999u08.gtx g2003a01.gtx g2003a02.gtx g2003a03.gtx g2003a04.gtx g2003alaska.gtx
  g2003conus.gtx g2003h01.gtx g2003p01.gtx g2003u01.bin g2003u02.bin g2003u03.bin g2003u04.bin g2003u05.bin g2003u06.bin g2003u07.bin g2003u08.bin g2009g01.bin g2009g01.gtx
  g2009h01.gtx g2009p01.bin g2009p01.gtx g2009s01.bin g2009s01.gtx g2012a_alaska.gtx g2012a_conus.gtx g2012a_guam.gtx g2012a_hawaii.gtx g2012a_puertorico.gtx g2012a_samoa.gtx
  g2012ba0.bin g2012ba0.gtx g2012bg0.bin g2012bg0.gtx g2012bh0.gtx g2012bp0.bin g2012bp0.gtx g2012bs0.bin g2012bs0.gtx g2012bu0.bin g2012bu0.gtx g2018p0.bin g2018p0.gtx
  g2018u0.bin g2018u0.gtx gahpgn.gsb gahpgn.las gahpgn.los gb_2019_z.asc gb_2019z.asc GCG2016.txt GCGM0811.TXT GDA94_GDA2020_conformal.gsb
  GDA94_GDA2020_conformal_and_distortion.gsb GDA94_GDA2020_conformal_christmas_island.gsb GDA94_GDA2020_conformal_cocos_island.gsb geo_igm_mar06.grd geoid03_conus.bin
  geoid03_conus.gtx geoid06_ak.bin geoid06_ak.gtx geoid09_ak.bin geoid09_ak.gtx geoid09_conus.bin geoid09_conus.gtx GEOID_BESSEL_Oesterreich.csv GEOID_GRS80_Oesterreich.csv
  GEOIDE-Ar16.gri gg10_gtbt.txt gg10_ld.txt gg10_ls.txt gg10_mart.txt gg10_mg.txt gg10_sb.txt gg10_sbv2.gtx gg10_sbv2.mnt gg10_sm.txt gg10_smv2.gtx gg10_smv2.mnt ggeoid16.gri
  ggf97a.txt ggf97a_corse.txt ggg00.txt ggg00_ld.txt ggg00_ls.txt ggg00_lsv2.gtx ggg00_mg.txt ggg00_mgv2.gtx ggg00_sb.txt ggg00_sbv2.gtx ggg00_sm.txt ggg00_smv2.gtx ggg00v2.gtx
  ggguy00.txt ggguy15.gtx ggker08v2.gtx ggm00.txt ggm00v2.gtx ggm04v1.gtx GGM10.txt ggpf02-Bora.gtx ggpf02-Huahine.gtx ggpf02-Maupiti.gtx ggpf02-Raiatea.gtx ggpf02-Tahaa.gtx
  ggpf08-Fakarava.gtx ggpf10-Moorea.gtx ggpf10-Tahiti.gtx ggr99.txt ggspm06v1.gtx GGSPM06v1.mnt gisbht1926-nzvd2016.gtx gisborne-1926-to-nzvd2016-conversion.csv gr2000g.gri
  gr3df97a.txt gr3dnc01b.mnt gr3dnc02b.mnt gr3dnc03a.mnt GS2783v1.QUE GS7783.GSB gugik-evrf2007.txt gugik-geoid2011-PL-EVRF2007-NH.txt gugik-geoid2011-PL-KRON86-NH.txt guhpgn.gsb
  guhpgn.las guhpgn.los GV_Hoehengrid_plus_Geoid_V3.csv GV_HoehenGrid_V1.csv gvr2000.gtx gvr2016.gtx hawaii hawaii.las hawaii.los hBG18.dat HeTa2010.gsb hihpgn.gsb hihpgn.las
  hihpgn.los href2008a.bin HREF2018B_NN2000_EUREF89.bin HS2GM15W.grd HS2TN15_NTv2.gsb HT2_0.byn HT2_1997.byn HT2_1997_CGG2013a.byn HT2_2002v70.byn HT2_2002v70_CGG2013a.byn
  HT2_2010v70.byn HT2_2010v70.gtx HT2_2010v70_CGG2013a.byn hu_2019m.asc hu_2019z.asc iahpgn.gsb iahpgn.las iahpgn.los Icegeoid_ISN2004.gri Icegeoid_ISN2004.gtx
  Icegeoid_ISN2016.gri Icegeoid_ISN2016.gtx Icegeoid_ISN93.gri Icegeoid_ISN93.gtx ilhpgn.gsb ilhpgn.las ilhpgn.los INAGEOID2020v1.gtx INAGEOID2020v2.gtx inhpgn.gsb inhpgn.las
  inhpgn.los is_lmi_Icegeoid_ISN2004.tif is_lmi_Icegeoid_ISN2016.tif is_lmi_Icegeoid_ISN93.tif is_lmi_ISN2004_ISN2016.tif is_lmi_ISN93_ISN2016.tif is_lmi_ISN_vel_beta.tif
  ISN2004_ISN2016.gsb ISN93_ISN2016.gsb it_2019m.asc it_2019z.asc jp_gsi_gsigeo2011.tif KSA-GEOID17.gra kshpgn.gsb kshpgn.las kshpgn.los kyhpgn.gsb kyhpgn.las kyhpgn.los
  lahpgn.gsb lahpgn.las lahpgn.los LCGM0811.TXT lt_2019m.asc lt_2019z.asc lv_2019m.asc lv_2019z.asc lyttelton-1937-to-nzvd2016-conversion.csv lyttht1937-nzvd2016.gtx MAY76V20.gsb
  May76v20.gsb MD mdhpgn.las mdhpgn.los mehpgn.gsb mehpgn.las mehpgn.los MGI1901_TO_SRBETRS89_NTv2.gsb mihpgn.gsb mihpgn.las mihpgn.los mk_2019_m.asc mk_2019_z.asc mk_2019m.asc
  mk_2019z.asc mnhpgn.gsb mnhpgn.las mnhpgn.los mohpgn.gsb mohpgn.las mohpgn.los motuht1953-nzvd2016.gtx moturiki-1953-to-nzvd2016-conversion.csv mshpgn.gsb mshpgn.las mshpgn.los
  mx_inegi_ggm10.tif NA27NA83.GSB na27na83.gsb NA27SCRS.GSB NA83SCRS.GSB NAD83-98.gsb NAD83v6VG.gvb NAD83v70VG.gvb nadcon5.as62.nad83_1993.as.lat.trn.20160901.b
  nadcon5.as62.nad83_1993.as.lon.trn.20160901.b nadcon5.gu63.nad83_1993.guamcnmi.lat.trn.20160901.b nadcon5.gu63.nad83_1993.guamcnmi.lon.trn.20160901.b
  nadcon5.nad27.nad83_1986.alaska.lat.trn.20160901.b nadcon5.nad27.nad83_1986.alaska.lon.trn.20160901.b nadcon5.nad27.nad83_1986.conus.lat.trn.20160901.b
  nadcon5.nad27.nad83_1986.conus.lon.trn.20160901.b nadcon5.nad83_1986.nad83_1992.alaska.lat.trn.20160901.b nadcon5.nad83_1986.nad83_1992.alaska.lon.trn.20160901.b
  nadcon5.nad83_1986.nad83_1993.hawaii.lat.trn.20160901.b nadcon5.nad83_1986.nad83_1993.hawaii.lon.trn.20160901.b nadcon5.nad83_1986.nad83_1993.prvi.lat.trn.20160901.b
  nadcon5.nad83_1986.nad83_1993.prvi.lon.trn.20160901.b nadcon5.nad83_1986.nad83_harn.conus.lat.trn.20160901.b nadcon5.nad83_1986.nad83_harn.conus.lon.trn.20160901.b
  nadcon5.ohd.nad83_1986.hawaii.lat.trn.20160901.b nadcon5.ohd.nad83_1986.hawaii.lon.trn.20160901.b nadcon5.pr40.nad83_1986.prvi.lat.trn.20160901.b
  nadcon5.pr40.nad83_1986.prvi.lon.trn.20160901.b nadcon5.sg1952.nad83_1986.stgeorge.lat.trn.20160901.b nadcon5.sg1952.nad83_1986.stgeorge.lon.trn.20160901.b
  nadcon5.sl1952.nad83_1986.stlawrence.lat.trn.20160901.b nadcon5.sl1952.nad83_1986.stlawrence.lon.trn.20160901.b nadcon5.sp1952.nad83_1986.stpaul.lat.trn.20160901.b
  nadcon5.sp1952.nad83_1986.stpaul.lon.trn.20160901.b napier-1962-to-nzvd2016-conversion.csv napiht1962-nzvd2016.gtx naptrans2008.gtx naptrans2018.gtx National_84_02_07_01.gsb
  NB2783v2.GSB NB2783v2.gsb NB7783v2.GSB NB7783v2.gsb nbhpgn.gsb nbhpgn.las nbhpgn.los nc_dittt_gr3dnc01b.tif nc_dittt_gr3dnc02b.tif nc_dittt_gr3dnc03a.tif
  nc_dittt_Ranc08_Circe.tif nchpgn.gsb nchpgn.las nchpgn.los ndhpgn.gsb ndhpgn.las ndhpgn.los nehpgn.gsb nehpgn.las nehpgn.los nelsht1955-nzvd2016.gtx
  nelson-1955-to-nzvd2016-conversion.csv New_Zealand_Quasigeoid_2016.csv njhpgn.gsb njhpgn.las njhpgn.los nl_2019m.asc nl_2019z.asc nl_nsgi_naptrans2018.tif nl_nsgi_nlgeo2018.tif
  nl_nsgi_rdcorr2018.tif nl_nsgi_rdtrans2018.tif NLCSRSV4A.GSB nlgeo2018.gtx nmhpgn.gsb nmhpgn.las nmhpgn.los no_kv_arcgp-2006-sk.tif no_kv_CD_above_Ell_ETRS89_v2021a.tif
  no_kv_ETRS89NO_NGO48_TIN.json no_kv_href2008a.tif no_kv_HREF2018B_NN2000_EUREF89.tif no_kv_NKGETRF14_EPSG7922_2000.tif NS778301.gsb NS778302.GSB NS778302.gsb nt_0599.gsb
  ntf_r93.gsb NTv1_0.gsb ntv1_can.dat NTv2_0.gsb ntv2_0.gsb NTv2_SN.gsb nvhpgn.gsb nvhpgn.las nvhpgn.los NVI27_05.GSB NVI93_05.GSB NVI98_05.GSB nyhpgn.gsb nyhpgn.las nyhpgn.los
  nz_linz_auckht1946-nzvd2016.tif nz_linz_blufht1955-nzvd2016.tif nz_linz_dublht1960-nzvd2016.tif nz_linz_duneht1958-nzvd2016.tif nz_linz_gisbht1926-nzvd2016.tif
  nz_linz_lyttht1937-nzvd2016.tif nz_linz_motuht1953-nzvd2016.tif nz_linz_napiht1962-nzvd2016.tif nz_linz_nelsht1955-nzvd2016.tif nz_linz_nzgd2kgrid0005.tif
  nz_linz_nzgeoid2009.tif nz_linz_nzgeoid2016.tif nz_linz_ontpht1964-nzvd2016.tif nz_linz_stisht1977-nzvd2016.tif nz_linz_taraht1970-nzvd2016.tif nz_linz_wellht1953-nzvd2016.tif
  nzgd2kgrid0005.gsb nzgeoid09.sid nzgeoid2009.gtx nzgeoid2016.gtx ohhpgn.gsb ohhpgn.las ohhpgn.los okhpgn.gsb okhpgn.las okhpgn.los ON27CSv1.GSB ON76CSv1.GSB ON83CSv1.GSB
  onetreepoint-1964-to-nzvd2016-conversion.csv ontpht1964-nzvd2016.gtx OSGM02_NI.txt OSGM02_RoI.txt OSGM15_Belfast.gri OSGM15_Belfast.gtx OSGM15_Malin.gri OSGM15_Malin.gtx
  OSTN02_NTv2.gsb OSTN02_OSGM02_GB.txt OSTN15_NTv2_OSGBtoETRS.gsb OSTN15_OSGM15_GB.txt pahpgn.gsb pahpgn.las pahpgn.los PE7783V2.GSB PE7783V2.gsb PENR2009.gsb pl07_2019m.asc
  pl07_2019z.asc pl86_2019m.asc pl86_2019z.asc pl_gugik_geoid2011-PL-EVRF2007-NH.tif pl_gugik_geoid2011-PL-KRON86-NH.tif PNG08.DAT PQV4.DAC prvi prvi.las prvi.los pt_2019_m.asc
  pt_2019_z.asc pt_2019m.asc pt_2019z.asc pt_dgt_D73_ETRS89_geo.tif pt_dgt_DLx_ETRS89_geo.tif pvhpgn.gsb pvhpgn.las pvhpgn.los QUE27-98.gsb RAC09.gtx RAC09.mnt RAF09.gtx
  RAF09.mnt RAF18.gtx RAF18.mnt RAF18b.mnt RAF20.tac RAGTBT2016.gtx RAGTBT2016.mnt RALD2016.gtx RALD2016.mnt RALDW842016.gtx RALDW842016.mnt RALS2016.gtx RALS2016.mnt
  RAMART2016.gtx RAMART2016.mnt RAMG2016.gtx RAMG2016.mnt Ranc08_Circe.mnt RAR07_bl.gtx RASPM2018.gtx RASPM2018.mnt rdcorr2018.gsb rdtrans2008.gsb rdtrans2018.gsb rgf93_ntf.gsb
  RGNC1991_IGN72GrandeTerre.gsb RGNC1991_NEA74Noumea.gsb ro_2019m.asc ro_2019z.asc SAD69_003.gsb SAD96_003.gsb SAGEOID2010.dat SC52_DAT.htm SC53_DAT.htm SC54_DAT.htm schpgn.gsb
  schpgn.las schpgn.los SD51_DAT.htm SD52_DAT.htm SD53_DAT.htm SD54_DAT.htm SD55_DAT.htm sdhpgn.gsb sdhpgn.las sdhpgn.los SE50_DAT.htm SE51_DAT.htm SE52_DAT.htm SE53_DAT.htm
  SE54_DAT.htm SE55_DAT.htm se_2019m.asc se_2019z.asc se_lantmateriet_SWEN17_RH2000.tif SEAust_21_06_00.gsb SeTa2016.gsb SF49_DAT.htm SF50_DAT.htm SF51_DAT.htm SF52_DAT.htm
  SF53_DAT.htm SF54_DAT.htm SF55_DAT.htm SF56_DAT.htm SG49_DAT.htm SG50_DAT.htm SG51_DAT.htm SG52_DAT.htm SG53_DAT.htm SG54_DAT.htm SG55_DAT.htm SG56_DAT.htm SH49_DAT.htm
  SH50_DAT.htm SH51_DAT.htm SH52_DAT.htm SH53_DAT.htm SH54_DAT.htm SH55_DAT.htm SH56_DAT.htm SI50_DAT.htm SI51_DAT.htm SI53_DAT.htm SI54_DAT.htm SI55_DAT.htm SI56_DAT.htm
  si_2019_m.asc si_2019_z.asc si_2019m.asc si_2019z.asc SIRGAS1995-to-SIRGAS2000.gsb SIRGAS2000-to-SIRGAS-CONSIR17P01.gsb SJ53_DAT.htm SJ54_DAT.htm SJ55_DAT.htm SJ56_DAT.htm
  SK27-83.gsb SK27-98.GSB SK27-98.gsb SK55_DAT.htm SK83-98.GSB SK83-98.gsb sk_gku_JTSK03_to_JTSK.tif sk_gku_Slovakia_ETRS89h_to_Baltic1957.tif
  sk_gku_Slovakia_ETRS89h_to_EVRF2007.tif Slovakia_ETRS89h_to_Baltic1957.gtx Slovakia_ETRS89h_to_EVRF2007.gtx Slovakia_JTSK03_to_JTSK.LAS Slovakia_JTSK03_to_JTSK.LOS sped2et.gsb
  SPED2ETV2.gsb stewartisland-1977-to-nzvd2016-conversion.csv stgeorge stgeorge.las stgeorge.los stisht1977-nzvd2016.gtx stlrnc stlrnc.las stlrnc.los stpaul stpaul.las stpaul.los
  SWEN17_RH2000.gtx taraht1970-nzvd2016.gtx taranaki-1970-to-nzvd2016-conversion.csv tas_1098.gsb tky2jgd.gsb tm75_etrs89.gsb TN TN15-ETRS89-to-AbInvA96_2020-IRF.gsb
  TN15-ETRS89-to-EBBWV14-IRF.gsb TN15-ETRS89-to-ECML14_NB-IRF.gsb TN15-ETRS89-to-EOS21-IRF.gsb TN15-ETRS89-to-EWR2-IRF.gsb TN15-ETRS89-to-FNL22-IRF.gsb
  TN15-ETRS89-to-GBK19-IRF.gsb TN15-ETRS89-to-HULLEE13-IRF.gsb TN15-ETRS89-to-MML07-IRF.gsb TN15-ETRS89-to-MOLDOR11-IRF.gsb TN15-ETRS89-to-MRH21-IRF.gsb
  TN15-ETRS89-to-MWC18-IRF.gsb TN15-ETRS89-to-SCM22-IRF.gsb TN15-ETRS89-to-TPEN11-IRF.gsb tnhpgn.las tnhpgn.los TO27CSv1.GSB TOR27CSv1.GSB touhokutaiheiyouoki2011.gsb
  ua_2019m.asc ua_2019z.asc uk_os_OSGM15_Belfast.tif uk_os_OSGM15_GB.tif uk_os_OSGM15_Malin.tif uk_os_OSTN15_NTv2_OSGBtoETRS.tif us_nga_egm08_25.tif us_nga_egm96_15.tif
  us_noaa_alaska.tif us_noaa_alhpgn.tif us_noaa_arhpgn.tif us_noaa_azhpgn.tif us_noaa_cnhpgn.tif us_noaa_cohpgn.tif us_noaa_conus.tif us_noaa_cshpgn.tif us_noaa_emhpgn.tif
  us_noaa_eshpgn.tif us_noaa_ethpgn.tif us_noaa_FL.tif us_noaa_flhpgn.tif us_noaa_g1999a01.tif us_noaa_g1999a02.tif us_noaa_g1999a03.tif us_noaa_g1999a04.tif us_noaa_g1999h01.tif
  us_noaa_g1999p01.tif us_noaa_g1999u01.tif us_noaa_g1999u02.tif us_noaa_g1999u03.tif us_noaa_g1999u04.tif us_noaa_g1999u05.tif us_noaa_g1999u06.tif us_noaa_g1999u07.tif
  us_noaa_g1999u08.tif us_noaa_g2003a01.tif us_noaa_g2003a02.tif us_noaa_g2003a03.tif us_noaa_g2003a04.tif us_noaa_g2003h01.tif us_noaa_g2003p01.tif us_noaa_g2009g01.tif
  us_noaa_g2009h01.tif us_noaa_g2009p01.tif us_noaa_g2009s01.tif us_noaa_g2012ba0.tif us_noaa_g2012bg0.tif us_noaa_g2012bh0.tif us_noaa_g2012bp0.tif us_noaa_g2012bs0.tif
  us_noaa_g2012bu0.tif us_noaa_g2018p0.tif us_noaa_g2018u0.tif us_noaa_gahpgn.tif us_noaa_geoid03_conus.tif us_noaa_geoid06_ak.tif us_noaa_geoid09_ak.tif
  us_noaa_geoid09_conus.tif us_noaa_guhpgn.tif us_noaa_hawaii.tif us_noaa_hihpgn.tif us_noaa_iahpgn.tif us_noaa_ilhpgn.tif us_noaa_inhpgn.tif us_noaa_kshpgn.tif
  us_noaa_kyhpgn.tif us_noaa_lahpgn.tif us_noaa_MD.tif us_noaa_mdhpgn.tif us_noaa_mehpgn.tif us_noaa_mihpgn.tif us_noaa_mnhpgn.tif us_noaa_mohpgn.tif us_noaa_mshpgn.tif
  us_noaa_nbhpgn.tif us_noaa_nchpgn.tif us_noaa_ndhpgn.tif us_noaa_nehpgn.tif us_noaa_njhpgn.tif us_noaa_nmhpgn.tif us_noaa_nvhpgn.tif us_noaa_nyhpgn.tif us_noaa_ohhpgn.tif
  us_noaa_okhpgn.tif us_noaa_pahpgn.tif us_noaa_prvi.tif us_noaa_pvhpgn.tif us_noaa_schpgn.tif us_noaa_sdhpgn.tif us_noaa_stgeorge.tif us_noaa_stlrnc.tif us_noaa_stpaul.tif
  us_noaa_TN.tif us_noaa_tnhpgn.tif us_noaa_uthpgn.tif us_noaa_vahpgn.tif us_noaa_vertconc.tif us_noaa_vertcone.tif us_noaa_vertconw.tif us_noaa_WI.tif us_noaa_wihpgn.tif
  us_noaa_wmhpgn.tif us_noaa_WO.tif us_noaa_wohpgn.tif us_noaa_wshpgn.tif us_noaa_wthpgn.tif us_noaa_wvhpgn.tif us_noaa_wyhpgn.tif uthpgn.gsb uthpgn.las uthpgn.los vahpgn.gsb
  vahpgn.las vahpgn.los vertconc.94 vertconc.gtx vertcone.94 vertcone.gtx vertconw.94 vertconw.gtx vic_0799.gsb wa_0400.gsb wa_0700.gsb wellht1953-nzvd2016.gtx
  wellington-1953-to-nzvd2016-conversion.csv WI wihpgn.las wihpgn.los wmhpgn.gsb wmhpgn.las wmhpgn.los WO wohpgn.las wohpgn.los wshpgn.gsb wshpgn.las wshpgn.los wthpgn.gsb
  wthpgn.las wthpgn.los wvhpgn.gsb wvhpgn.las wvhpgn.los WW15MGH.GRD wyhpgn.gsb wyhpgn.las wyhpgn.los za_cdngi_sageoid2010.tif
`.trim().split(/\s+/));

/** The systems in the same database that measure from the middle of the earth
 * or of another body, along three straight axes or by an angle there: all that
 * are no geographic ones, of every authority, each by its code. */
export const GEOCENTRIC: ReadonlySet<string> = new Set(`
  EPSG:3822 EPSG:3887 EPSG:4000 EPSG:4039 EPSG:4073 EPSG:4079 EPSG:4328 EPSG:4330 EPSG:4331 EPSG:4332 EPSG:4333 EPSG:4334 EPSG:4335 EPSG:4336 EPSG:4337 EPSG:4338
  EPSG:4340 EPSG:4342 EPSG:4344 EPSG:4346 EPSG:4348 EPSG:4350 EPSG:4352 EPSG:4354 EPSG:4356 EPSG:4358 EPSG:4360 EPSG:4362 EPSG:4364 EPSG:4366 EPSG:4368 EPSG:4370
  EPSG:4372 EPSG:4374 EPSG:4376 EPSG:4378 EPSG:4380 EPSG:4382 EPSG:4384 EPSG:4385 EPSG:4387 EPSG:4389 EPSG:4465 EPSG:4468 EPSG:4473 EPSG:4479 EPSG:4481 EPSG:4556
  EPSG:4882 EPSG:4884 EPSG:4886 EPSG:4888 EPSG:4890 EPSG:4892 EPSG:4894 EPSG:4896 EPSG:4897 EPSG:4899 EPSG:4906 EPSG:4908 EPSG:4910 EPSG:4911 EPSG:4912 EPSG:4913
  EPSG:4914 EPSG:4915 EPSG:4916 EPSG:4917 EPSG:4918 EPSG:4919 EPSG:4920 EPSG:4922 EPSG:4924 EPSG:4926 EPSG:4928 EPSG:4930 EPSG:4932 EPSG:4934 EPSG:4936 EPSG:4938
  EPSG:4940 EPSG:4942 EPSG:4944 EPSG:4946 EPSG:4948 EPSG:4950 EPSG:4952 EPSG:4954 EPSG:4956 EPSG:4958 EPSG:4960 EPSG:4962 EPSG:4964 EPSG:4966 EPSG:4968 EPSG:4970
  EPSG:4972 EPSG:4974 EPSG:4976 EPSG:4978 EPSG:4980 EPSG:4982 EPSG:4984 EPSG:4986 EPSG:4988 EPSG:4990 EPSG:4992 EPSG:4994 EPSG:4996 EPSG:4998 EPSG:5011 EPSG:5244
  EPSG:5250 EPSG:5262 EPSG:5322 EPSG:5332 EPSG:5341 EPSG:5352 EPSG:5358 EPSG:5363 EPSG:5368 EPSG:5369 EPSG:5379 EPSG:5391 EPSG:5487 EPSG:5544 EPSG:5558 EPSG:5591
  EPSG:5828 EPSG:5884 EPSG:6133 EPSG:6309 EPSG:6317 EPSG:6320 EPSG:6323 EPSG:6363 EPSG:6666 EPSG:6704 EPSG:6781 EPSG:6934 EPSG:6978 EPSG:6981 EPSG:6985 EPSG:6988
  EPSG:7071 EPSG:7134 EPSG:7137 EPSG:7371 EPSG:7656 EPSG:7658 EPSG:7660 EPSG:7662 EPSG:7664 EPSG:7677 EPSG:7679 EPSG:7681 EPSG:7684 EPSG:7789 EPSG:7796 EPSG:7815
  EPSG:7842 EPSG:7879 EPSG:7884 EPSG:7914 EPSG:7916 EPSG:7918 EPSG:7920 EPSG:7922 EPSG:7924 EPSG:7926 EPSG:7928 EPSG:7930 EPSG:8084 EPSG:8227 EPSG:8230 EPSG:8233
  EPSG:8238 EPSG:8242 EPSG:8247 EPSG:8250 EPSG:8253 EPSG:8397 EPSG:8401 EPSG:8425 EPSG:8429 EPSG:8541 EPSG:8543 EPSG:8683 EPSG:8697 EPSG:8816 EPSG:8898 EPSG:8905
  EPSG:8915 EPSG:8917 EPSG:8919 EPSG:8921 EPSG:8923 EPSG:8925 EPSG:8927 EPSG:8929 EPSG:8931 EPSG:8933 EPSG:8935 EPSG:8937 EPSG:8939 EPSG:8941 EPSG:8943 EPSG:8945
  EPSG:8947 EPSG:9001 EPSG:9004 EPSG:9007 EPSG:9010 EPSG:9015 EPSG:9070 EPSG:9073 EPSG:9138 EPSG:9146 EPSG:9151 EPSG:9182 EPSG:9266 EPSG:9292 EPSG:9307 EPSG:9331
  EPSG:9378 EPSG:9468 EPSG:9545 EPSG:9694 EPSG:9700 EPSG:9753 EPSG:9775 EPSG:9780 EPSG:9892 EPSG:9988 EPSG:20039 IGNF:AMANU49 IGNF:AMANU63 IGNF:AMST63 IGNF:ANAA47
  IGNF:ANAA92 IGNF:APAT48 IGNF:APAT49 IGNF:APAT80 IGNF:APAT86 IGNF:ATI IGNF:ATIG IGNF:ATUO63 IGNF:BIEN55 IGNF:C67I95 IGNF:CAD97 IGNF:CADA80 IGNF:CAPBP55
  IGNF:CAPJP55 IGNF:CLIP67 IGNF:CROZ63 IGNF:CSG67 IGNF:ED50 IGNF:EFATE57 IGNF:ETRS89 IGNF:EUROPA54 IGNF:FAKA50 IGNF:FANGA50 IGNF:FANGA64 IGNF:FANGA651
  IGNF:FANGA652 IGNF:FANGA66 IGNF:FANGA84 IGNF:FATU55 IGNF:GLOR77CAR IGNF:GLOR77MHG IGNF:GTN51 IGNF:GUAD48 IGNF:GUADANN IGNF:GUADFM IGNF:GUADFM49 IGNF:HAO49
  IGNF:HAO58 IGNF:HAO67 IGNF:HAOAM67 IGNF:HARA49 IGNF:HIKU50 IGNF:HIVA60 IGNF:HIVA67 IGNF:IGN63 IGNF:IGN72 IGNF:JULES55 IGNF:KAUE70 IGNF:KERG62CAR IGNF:KERG62K0
  IGNF:LIFOU56 IGNF:LUREF IGNF:LURES IGNF:MAKE50 IGNF:MANGA51 IGNF:MARE53 IGNF:MARQUI72 IGNF:MART38 IGNF:MARTFD IGNF:MAUPITI IGNF:MAYO50 IGNF:MHEFO55F
  IGNF:MHEFO55M IGNF:MHPF67 IGNF:MOHO55 IGNF:MOOREA87 IGNF:MOP90 IGNF:MURU51 IGNF:MURU59 IGNF:MURU62 IGNF:MURU78 IGNF:NC51 IGNF:NEA74 IGNF:NOVA53 IGNF:NTF
  IGNF:NUKU72 IGNF:OUVE72 IGNF:OUVEA72 IGNF:PETRELS72 IGNF:PGP50 IGNF:PMAR55 IGNF:PMARP55 IGNF:RAIA53 IGNF:RAIV54 IGNF:RAIV66 IGNF:RANGI47 IGNF:RANGI59
  IGNF:RANGI68 IGNF:RAPA55 IGNF:RAPA80 IGNF:REUN47 IGNF:REUN49 IGNF:RGAF09 IGNF:RGF93 IGNF:RGFG95 IGNF:RGM04 IGNF:RGNC IGNF:RGPF IGNF:RGR92 IGNF:RGSPM06
  IGNF:RGTAAF07 IGNF:RGWF96 IGNF:RRAF IGNF:RRAF91 IGNF:RUSAT84 IGNF:SAT84 IGNF:ST84 IGNF:ST87 IGNF:STPL69 IGNF:STPM50 IGNF:TAHAA IGNF:TAHAA53 IGNF:TAHI51
  IGNF:TAHI79 IGNF:TAKA69 IGNF:TANNA IGNF:TERA50 IGNF:TETIA90 IGNF:TIKE50 IGNF:TIKE60 IGNF:TROM56 IGNF:TUAM86 IGNF:TUBU55 IGNF:TUBU69 IGNF:TURI69 IGNF:WALL76
  IGNF:WALL78 IGNF:WGS72 IGNF:WGS84 IGNF:WGS84GUAD NKG:ETRF00 NKG:ETRF14 IAU_2015:19902 IAU_2015:39902 IAU_2015:49902 IAU_2015:59902 IAU_2015:60802 IAU_2015:69902
  IAU_2015:79902 IAU_2015:80702 IAU_2015:89902 IAU_2015:100003602 IAU_2015:200000102 IAU_2015:200043302
`.trim().split(/\s+/));
