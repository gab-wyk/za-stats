from zastats.green_drop import parse

TEXT = """
Table 172 - Limpopo 2024 Green Drop Audit Results Summary

                        2013     2021     2024       2024 GD
 WSA Name                                                          Contenders
                         (%)      (%)     (%)*
 Mogalakwena LM          84%      26%    59%↑                                   Rebone Ponds
 Lephalale LM               56%        32%      33%↑                                           Witpoort
 Modimolle/
                            48%        33%      32%↓                                           Mabaleng
 Mookgophong LM
 Rand West City LM                       24%       16%↓
 Dipaleseng LM                 3%        4%     0.4%↓                    Balfour
 !Kai! Garib LM               34%        13%     0%↓                     Keimoes
 JB Marks LM**                     84%    73%↓                           Ventersdorp
                 Totals       -         -          -              0
Table 1 - National 2024 Green Drop Audit Results Summary
 Eastern Cape            65%      54%    33%↓
                 Totals       -         -          -
Table 172 - Limpopo 2024 Green Drop Audit Results Summary ........................ 329
"""


def test_parse_rows_wrapped_names_and_blank_years():
    d = parse(TEXT).set_index("wsa")
    assert list(d.index) == [
        "Mogalakwena LM",
        "Lephalale LM",
        "Modimolle/Mookgophong LM",
        "Rand West City LM",
        "Dipaleseng LM",
        "!Kai! Garib LM",
        "JB Marks LM",
    ]
    assert d.loc["Mogalakwena LM", "green_2024"] == 59
    assert d.loc["Modimolle/Mookgophong LM", "green_2013"] == 48
    assert d.loc["Rand West City LM"].isna()["green_2013"]
    assert d.loc["Rand West City LM", "green_2021"] == 24
    assert d.loc["Dipaleseng LM", "green_2024"] == 0.4
    assert (d["province"] == "LP").all()
