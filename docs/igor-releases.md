# The lab's Igor code releases, matched to commits

Lab members who did not use git installed the Igor procedures from zips that Tony made, kept on the lab server in
`R:\Physiology-Moenter_Lab\AllUsers\tdAnalysisVersions\old` (two newer zips are in the folder above it). Because of
these releases, a result someone else made in Igor ran on the zip they had installed, not on a commit. To pin the code
behind such a result, find the release they were using, then read its commit below.

Method (2026-12-09): the `.ipf` files in each zip (line endings made LF) were compared with every commit on every branch
of `syncytium2/coding-project` (1,637 commits), file by file by name. A zip matches a commit when every `.ipf` in the zip
equals that commit's file of the same name and the commit has no `.ipf` the zip lacks. When several commits have the
same `.ipf` files, the table gives the last one dated on or before the zip.

| Zip | sha256 (first 12) | `.ipf` | Commit | Note |
|---|---|---|---|---|
| `td analysis 20180604a.zip` | `5fd50c9defb3` | 82 | `b9f61e3` (2018-05-25) | 4 more commits of 2018-05-25, and `e5b0404` (2018-06-09), have the same files |
| `td analysis 20181016a.zip` | `9c159bc6c5a6` | 82 | `374f469` (2018-10-16) | |
| `td analysis 20181106a.zip` | `005cbd22a04f` | 82 | `77a9afb` (2018-11-07) | the commit came the day after the zip |
| `td analysis 20190501a.zip` | `53651d312151` | 83 | `91a6e56` (2019-05-01) | |
| `td analysis 20190516.zip` | `efa6e0c0449c` | 83 | `4ac3d0d` (2019-05-16) | |
| `td analysis 20190517a.zip` | `9904ee34da90` | 83 | `33cde52` (2019-05-17) | |
| `td analysis 20190703.zip` | `03af7b82536a` | 83 | `c9677c6` (2019-07-03) | |
| `td analysis 20190703z.zip` | `64abeefb7200` | 83 | `f2457bd` (2019-07-03) | |
| `td analysis 20200724a.zip` | `4c49607c7243` | 85 | `a1fb279` (2020-07-05) **plus one uncommitted change** | see below |
| `td analysis 20210111a.zip` | `d86c8b81626c` | 85 | `d590454` (2021-01-11) | |
| `td analysis 20210122a.zip` | `d18e3a19624b` | 85 | `44488a5` (2021-01-22) | |
| `td analysis 20210122b.zip` | `b4960460b63d` | 85 | `6265548` (2021-01-22) | |
| `td analysis 20210127a.zip` | `c2c553f4a1f2` | 85 | `b0eb969` (2021-01-27) | |
| `td analysis 20210205b.zip` | `1a38fafe6ef1` | 85 | `24a4070` (2021-02-05) | |
| `td analysis 20210207a.zip` | `3b52267ec402` | 86 | `113578a` (2021-02-07) | `9b0715c`, the same day, has the same files |
| `td analysis 20210527.zip` | `a339e992fc66` | 107 | `5bea9a1` (2021-05-27) **plus one uncommitted comment** | `JP_smartConcInt_vAGG.ipf` has one added comment line; no code differs. 3 more commits of 2021-05-27/28 have the same files otherwise |
| `coding-project-AGG-2024-03-22.zip` | `072b8b4e063b` | 200 | `5de083f` (2024-03-22) | merge into `AGG_master`; `67f3278` has the same files |
| `coding-project-master 20241220.zip` | `47f3b2b3a532` | 230 | `65e61e9` (2024-09-17) | `master` as it stands |

The zips from before git (`td analysis <datecode>.zip`, 2015-10-14 to 2017-02-06, and `td analysis Igor7 <datecode>.zip`,
2017-02-22 to 2018-02-26) are on coding-project's branches `pre-git/td-analysis` and `pre-git/td-analysis-igor7`, one
commit per zip. The last of them, `td analysis Igor7 20180226.zip`, has the same `.ipf` files as `8a65e8b`, git's first
commit.

## `td analysis 20200724a.zip`: an inactivation fit start found in no commit

The release's `actinact_v4_3.ipf` (file dated 2020-07-13) differs from every commit in one line of `sInactfitBoltz2`: the
inactivation Boltzmann fit starts V1/2 at −0.010 V. The commits start it at −0.050 V from 2019-10-23 (`d04eb75`) and at
−0.040 V from 2020-08-01 (`041421e`). This was the release from 2020-07-24 until `20210111a`.

The starting value is not supposed to change a fit, but here it does. Cerebro's fitter, started at −0.010 V on the ten
2020 inactivation cases (`fast mkp gnrh pna kv.pxp`), gives a V1/2 near −0.47 V and a positive slope for three of them
(20200311c s25, 20200311e s8, 20200312c s21); it gives the same fits as before for the other seven. Started at −0.040 V,
none change. Igor's fitter was not run from −0.010 V, so whether Igor fails on the same cells is not known. An
inactivation fit made with this release by someone other than Tony needs checking.
